import base64
import hashlib
import hmac
import json
import secrets
import time
from collections import defaultdict
from threading import Lock
from typing import Any, Dict, Optional

PBKDF2_PREFIX = "pbkdf2_sha256"
PBKDF2_ITERATIONS = 120_000


def is_password_hashed(value: str) -> bool:
    return isinstance(value, str) and value.startswith(f"{PBKDF2_PREFIX}$")


def hash_password(plain: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        plain.encode("utf-8"),
        salt.encode("utf-8"),
        PBKDF2_ITERATIONS,
    )
    digest = base64.urlsafe_b64encode(dk).decode("ascii")
    return f"{PBKDF2_PREFIX}${PBKDF2_ITERATIONS}${salt}${digest}"


def verify_password(plain: str, stored: str) -> bool:
    if not stored or not isinstance(stored, str):
        return False
    if is_password_hashed(stored):
        parts = stored.split("$")
        if len(parts) != 4:
            return False
        _, iters_str, salt, expected = parts
        try:
            iters = int(iters_str)
        except ValueError:
            return False
        dk = hashlib.pbkdf2_hmac(
            "sha256",
            plain.encode("utf-8"),
            salt.encode("utf-8"),
            iters,
        )
        actual = base64.urlsafe_b64encode(dk).decode("ascii")
        return hmac.compare_digest(actual, expected)
    # Fallback for legacy plaintext before migration
    return hmac.compare_digest(plain, stored)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    pad = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + pad)


def create_token(payload: Dict[str, Any], secret: str, ttl_seconds: int) -> str:
    body = dict(payload)
    body["exp"] = int(time.time()) + ttl_seconds
    raw = json.dumps(body, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    b64 = _b64url_encode(raw)
    sig = hmac.new(secret.encode("utf-8"), b64.encode("ascii"), hashlib.sha256).digest()
    return f"{b64}.{_b64url_encode(sig)}"


def verify_token(token: str, secret: str) -> Optional[Dict[str, Any]]:
    if not token or "." not in token:
        return None
    try:
        b64, sig_b64 = token.split(".", 1)
        expected_sig = hmac.new(
            secret.encode("utf-8"), b64.encode("ascii"), hashlib.sha256
        ).digest()
        actual_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(actual_sig, expected_sig):
            return None
        data = json.loads(_b64url_decode(b64).decode("utf-8"))
        if int(data.get("exp", 0)) < int(time.time()):
            return None
        return data
    except Exception:
        return None


MIME_BY_EXT = {
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
}


def detect_image_ext(raw: bytes) -> Optional[str]:
    """Validate uploaded image bytes via magic headers (blocks SVG/HTML XSS)."""
    if len(raw) < 12:
        return None
    if raw[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if raw[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return ".webp"
    return None


def image_content_type(ext: str) -> str:
    return MIME_BY_EXT.get(ext.lower(), "application/octet-stream")


class RateLimiter:
    """In-memory sliding-window rate limiter per client key with periodic pruning."""

    def __init__(self, max_requests: int, window_seconds: int):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: Dict[str, list[float]] = defaultdict(list)
        self._lock = Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            if len(self._hits) > 500:
                stale = [
                    k for k, ts in self._hits.items()
                    if not ts or ts[-1] <= cutoff
                ]
                for k in stale:
                    del self._hits[k]
            hits = [t for t in self._hits[key] if t > cutoff]
            if len(hits) >= self.max_requests:
                self._hits[key] = hits
                return False
            hits.append(now)
            self._hits[key] = hits
            return True
