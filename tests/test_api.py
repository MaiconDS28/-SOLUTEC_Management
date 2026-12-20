import io
import os
import tempfile
import unittest
from pathlib import Path

# Use an isolated temporary SQLite DB before importing backend modules
_TMP_DIR = tempfile.TemporaryDirectory()
os.environ["DB_PATH"] = str(Path(_TMP_DIR.name) / "test_solutec.db")
os.environ["INIT_ADM_USER"] = "adm"
os.environ["INIT_ADM_PASS"] = "adm_secret_123"
os.environ["INIT_FUNC_USER"] = "func"
os.environ["INIT_FUNC_PASS"] = "func_secret_123"

from fastapi.testclient import TestClient  # noqa: E402
from backend.main import app  # noqa: E402
from backend.database import get_state, init_db  # noqa: E402
from backend.security import is_password_hashed  # noqa: E402


# Minimal valid 1x1 PNG bytes
VALID_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\x0f\x00"
    b"\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82"
)


class TestSolutecAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        cls.client = TestClient(app)

    def _login(self, u: str, p: str) -> str:
        r = self.client.post("/api/login", json={"u": u, "p": p})
        self.assertEqual(r.status_code, 200, r.text)
        data = r.json()
        self.assertTrue(data["ok"])
        self.assertIn("token", data)
        return data["token"]

    def test_01_passwords_are_hashed_in_sqlite(self):
        st = get_state()
        for usr in st["users"]:
            self.assertTrue(is_password_hashed(usr["p"]), f"User {usr['u']} not hashed")

    def test_02_public_state_leaks_no_private_data(self):
        r = self.client.get("/api/public/state")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertIn("site", data)
        self.assertNotIn("users", data)
        self.assertNotIn("cl", data)
        self.assertNotIn("notas", data)
        self.assertNotIn("igToken", data["site"])

    def test_03_private_endpoints_require_auth(self):
        self.assertEqual(self.client.get("/api/state").status_code, 401)
        self.assertEqual(self.client.put("/api/state", json={"site": {}}).status_code, 401)
        self.assertEqual(self.client.post("/api/reset").status_code, 401)
        self.assertEqual(self.client.get("/api/backup").status_code, 401)

    def test_04_login_and_state_sanitization(self):
        bad = self.client.post("/api/login", json={"u": "adm", "p": "wrong"})
        self.assertEqual(bad.status_code, 401)

        token = self._login("adm", "adm_secret_123")
        r = self.client.get("/api/state", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(r.status_code, 200)
        st = r.json()
        for usr in st["users"]:
            self.assertNotIn("p", usr)
            self.assertTrue(usr["hasPass"])

    def test_05_non_adm_cannot_reset_or_overwrite_users(self):
        func_token = self._login("func", "func_secret_123")
        headers = {"Authorization": f"Bearer {func_token}"}
        self.assertEqual(self.client.post("/api/reset", headers=headers).status_code, 403)

        st = self.client.get("/api/state", headers=headers).json()
        # Attempt to escalate privileges by tampering users array
        st["users"] = [{"u": "hacker", "newPassword": "123", "role": "adm", "n": "H"}]
        r = self.client.put("/api/state", json=st, headers=headers)
        self.assertEqual(r.status_code, 200)

        # Hacker login must fail; original adm still works
        self.assertEqual(
            self.client.post("/api/login", json={"u": "hacker", "p": "123"}).status_code,
            401,
        )
        self._login("adm", "adm_secret_123")

    def test_06_public_quote_submission_and_upload_validation(self):
        # Reject SVG / fake image
        bad_up = self.client.post(
            "/api/public/upload",
            files={"file": ("evil.svg", io.BytesIO(b"<svg><script>alert(1)</script></svg>"), "image/svg+xml")},
        )
        self.assertEqual(bad_up.status_code, 400)

        # Accept real PNG
        ok_up = self.client.post(
            "/api/public/upload",
            files={"file": ("photo.png", io.BytesIO(VALID_PNG), "image/png")},
        )
        self.assertEqual(ok_up.status_code, 200, ok_up.text)
        img_url = ok_up.json()["url"]
        self.assertTrue(img_url.startswith("assets/uploads/"))

        # Submit public quote
        sol_r = self.client.post(
            "/api/public/solicitacoes",
            json={
                "k": "Orçamento",
                "n": "Carlos Silva",
                "t": "(61) 99999-1234",
                "v": "Civic 2021",
                "sv": "Reparo de trincas",
                "x": "Trinca pequena no lado direito",
                "imgs": [img_url],
            },
        )
        self.assertEqual(sol_r.status_code, 200, sol_r.text)

        # Verify staff sees the quote with attached image
        adm_token = self._login("adm", "adm_secret_123")
        st = self.client.get("/api/state", headers={"Authorization": f"Bearer {adm_token}"}).json()
        self.assertTrue(any(x["n"] == "Carlos Silva" and img_url in x["imgs"] for x in st["sol"]))

        # Verify uploaded image is served via /assets/uploads/... with caching & correct MIME
        img_resp = self.client.get("/" + img_url)
        self.assertEqual(img_resp.status_code, 200)
        self.assertEqual(img_resp.headers.get("content-type"), "image/png")
        self.assertIn("immutable", img_resp.headers.get("cache-control", ""))
        self.assertEqual(img_resp.content, VALID_PNG)

        # Clean up uploaded test image
        from backend.settings import FRONT_DIR
        uploaded_path = FRONT_DIR / img_url
        if uploaded_path.exists():
            uploaded_path.unlink()

    def test_07_health_security_headers_and_pwa_assets(self):
        r = self.client.get("/api/health")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["db"], "sqlite")
        self.assertIn(data["upload_storage"], ("disk", "db"))
        self.assertEqual(r.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(r.headers.get("x-frame-options"), "SAMEORIGIN")
        self.assertIn("strict-origin", r.headers.get("referrer-policy", ""))

        self.assertEqual(self.client.get("/").status_code, 200)
        man = self.client.get("/manifest.json")
        self.assertEqual(man.status_code, 200)
        self.assertIn("SOLUTEC", man.text)
        rob = self.client.get("/robots.txt")
        self.assertEqual(rob.status_code, 200)
        self.assertIn("Disallow: /api/", rob.text)

    def test_08_db_backed_upload_storage_serves_image(self):
        import backend.database as db_mod

        prev_mode = db_mod.UPLOAD_STORAGE
        db_mod.UPLOAD_STORAGE = "db"
        try:
            rel_url = db_mod.save_uploaded_file("deadbeef123456.png", "image/png", VALID_PNG)
            self.assertEqual(rel_url, "assets/uploads/deadbeef123456.png")
            r = self.client.get("/" + rel_url)
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.headers.get("content-type"), "image/png")
            self.assertEqual(r.content, VALID_PNG)
        finally:
            db_mod.UPLOAD_STORAGE = prev_mode

        # Reject invalid/traversal filenames
        self.assertEqual(self.client.get("/assets/uploads/nonexistent_safe.png").status_code, 404)
        self.assertEqual(self.client.get("/assets/uploads/..%2F..%2Frun.py").status_code, 404)

    def test_09_concurrent_public_solicitacao_not_lost_on_staff_save(self):
        adm_token = self._login("adm", "adm_secret_123")
        headers = {"Authorization": f"Bearer {adm_token}"}

        # 1. Staff fetches state at T0
        st_resp = self.client.get("/api/state", headers=headers)
        self.assertEqual(st_resp.status_code, 200)
        loaded_at = st_resp.headers.get("x-state-updated-at")
        self.assertTrue(loaded_at)
        stale_state = st_resp.json()

        # 2. Customer submits a new quote at T1 while staff has stale state
        sol_r = self.client.post(
            "/api/public/solicitacoes",
            json={
                "k": "Orçamento",
                "n": "Maria Concorrente",
                "t": "(61) 98888-7777",
                "v": "Corolla 2023",
                "sv": "Polimento técnico",
                "x": "Risco na porta",
            },
        )
        self.assertEqual(sol_r.status_code, 200, sol_r.text)
        new_sol_id = sol_r.json()["solicitacao"]["id"]

        # 3. Staff saves stale state (without Maria's quote) with X-State-Loaded-At
        put_r = self.client.put(
            "/api/state",
            json=stale_state,
            headers={**headers, "X-State-Loaded-At": loaded_at},
        )
        self.assertEqual(put_r.status_code, 200, put_r.text)
        put_data = put_r.json()
        preserved_ids = [s["id"] for s in put_data.get("preserved_sols", [])]
        self.assertIn(new_sol_id, preserved_ids)

        # 4. Verify Maria's quote is still persisted in DB
        latest = self.client.get("/api/state", headers=headers).json()
        self.assertTrue(any(s.get("id") == new_sol_id for s in latest["sol"]))

    def test_10_change_password_and_restore_backup(self):
        func_token = self._login("func", "func_secret_123")
        func_headers = {"Authorization": f"Bearer {func_token}"}

        # Wrong current password rejected
        bad_pw = self.client.post(
            "/api/change-password",
            json={"currentPassword": "wrong", "newPassword": "new_func_999"},
            headers=func_headers,
        )
        self.assertEqual(bad_pw.status_code, 401)

        # Correct current password succeeds
        ok_pw = self.client.post(
            "/api/change-password",
            json={"currentPassword": "func_secret_123", "newPassword": "new_func_999"},
            headers=func_headers,
        )
        self.assertEqual(ok_pw.status_code, 200)

        # Old password fails, new password logs in
        self.assertEqual(
            self.client.post("/api/login", json={"u": "func", "p": "func_secret_123"}).status_code,
            401,
        )
        self._login("func", "new_func_999")

        # Non-ADM cannot restore backup
        self.assertEqual(
            self.client.post("/api/restore", json={"site": {}, "users": []}, headers=func_headers).status_code,
            403,
        )

        # ADM downloads backup and restores it cleanly
        adm_token = self._login("adm", "adm_secret_123")
        adm_headers = {"Authorization": f"Bearer {adm_token}"}
        bkp = self.client.get("/api/backup", headers=adm_headers)
        self.assertEqual(bkp.status_code, 200)
        bkp_json = bkp.json()

        # Invalid backup fails with 400
        self.assertEqual(
            self.client.post("/api/restore", json={"bad": True}, headers=adm_headers).status_code,
            400,
        )
        # Valid backup restores with 200
        rest = self.client.post("/api/restore", json=bkp_json, headers=adm_headers)
        self.assertEqual(rest.status_code, 200, rest.text)
        self.assertTrue(rest.json()["ok"])


if __name__ == "__main__":
    unittest.main()
