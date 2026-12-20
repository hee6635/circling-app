"""
Circling (서클링) updates for the home server: AppDaemon app.

Every 30 minutes it looks at the GitHub release "apk" of hee6635/circling-app. When there is a newer build it
downloads circling.apk, checks its SHA-256, and puts it in Home Assistant's www folder:

    www/circling/circling.apk
    www/circling/circling.json   {versionCode, versionName, sha256, size}   (written last)

Home Assistant serves that folder at http://<home server>/local/circling/, where the app checks for updates.
The repository is private, so the GitHub API needs a read-only token (see apps.yaml below).

apps.yaml:
    circling_apk:
      module: circling_apk
      class: CirclingApk
      repo: hee6635/circling-app
      token: !secret circling_github_token     # fine-grained token: this repo only, Contents: Read-only
      # www_dir: /homeassistant/www            # optional; found automatically

secrets.yaml (AppDaemon's):
    circling_github_token: github_pat_...
"""
import hashlib
import json
import os
import urllib.request

import appdaemon.plugins.hass.hassapi as hass

API = "https://api.github.com"


class CirclingApk(hass.Hass):
    def initialize(self):
        self.repo = self.args.get("repo", "hee6635/circling-app")
        self.token = self.args.get("token", "")
        www = self.args.get("www_dir") or next((p for p in ("/homeassistant/www", "/config/www", "/conf/www") if os.path.isdir(p)), "/config/www")
        self.dir = os.path.join(www, "circling")
        os.makedirs(self.dir, exist_ok=True)
        self.run_every(self.apk_job, "now+20", 30 * 60)

    def _req(self, url, accept="application/vnd.github+json"):
        r = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "circling-homeserver"})
        if self.token:
            r.add_header("Authorization", "Bearer " + self.token)
        return urllib.request.urlopen(r, timeout=60)

    def _asset(self, rel, name):
        return next((a for a in rel.get("assets", []) if a.get("name") == name), None)

    def apk_job(self, kwargs):
        try:
            with self._req(f"{API}/repos/{self.repo}/releases/tags/apk") as r:
                rel = json.load(r)
            ja, aa = self._asset(rel, "circling.json"), self._asset(rel, "circling.apk")
            if not ja or not aa:
                self.log("circling: release has no circling.json / circling.apk yet")
                return
            with self._req(ja["url"], "application/octet-stream") as r:
                info = json.loads(r.read().decode("utf-8"))

            have = 0
            jpath = os.path.join(self.dir, "circling.json")
            if os.path.exists(jpath):
                try:
                    with open(jpath, encoding="utf-8") as f:
                        have = int(json.load(f).get("versionCode", 0))
                except Exception:
                    have = 0
            if int(info.get("versionCode", 0)) <= have:
                return  # already have this build

            tmp = os.path.join(self.dir, "circling.apk.part")
            h = hashlib.sha256()
            with self._req(aa["url"], "application/octet-stream") as r, open(tmp, "wb") as f:
                while True:
                    chunk = r.read(1 << 16)
                    if not chunk:
                        break
                    f.write(chunk)
                    h.update(chunk)
            if info.get("sha256") and h.hexdigest() != info["sha256"]:
                os.remove(tmp)
                self.log("circling: checksum mismatch, skipped", level="WARNING")
                return
            os.replace(tmp, os.path.join(self.dir, "circling.apk"))
            with open(jpath + ".part", "w", encoding="utf-8") as f:
                json.dump(info, f)
            os.replace(jpath + ".part", jpath)  # the app sees the new version only after the APK is in place
            self.log(f"circling: {info.get('versionName')} ready for in-app update")
        except Exception as e:
            self.log(f"circling: update check failed: {e}", level="WARNING")
