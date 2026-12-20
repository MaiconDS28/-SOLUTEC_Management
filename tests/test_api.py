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

        # Clean up uploaded test image
        from backend.settings import FRONT_DIR
        uploaded_path = FRONT_DIR / img_url
        if uploaded_path.exists():
            uploaded_path.unlink()


if __name__ == "__main__":
    unittest.main()
