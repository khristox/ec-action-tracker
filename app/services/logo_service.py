# app/services/logo_service.py
import logging
import mimetypes
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Optional

from app.core.config import settings

logger = logging.getLogger(__name__)

LOGO_CID = "org_logo"                      # used as <img src="cid:org_logo">
_APP_DIR = Path(__file__).resolve().parent.parent
_CANDIDATES = [
    _APP_DIR / "static" / name
    for name in ("logo.png", "logo.jpg", "logo.jpeg", "images.jpeg", "images.jpg")
]


@lru_cache(maxsize=1)
def _load_logo_file() -> Optional[Dict[str, Any]]:
    configured = getattr(settings, "LOGO_PATH", None)
    paths = ([Path(configured)] if configured else []) + _CANDIDATES
    for p in paths:
        if p.is_file():
            return {
                "data": p.read_bytes(),
                "mime_type": mimetypes.guess_type(p.name)[0] or "image/png",
            }
    return None


class LogoService:
    @staticmethod
    def get_logo_info() -> Optional[Dict[str, Any]]:
        """Public https URL if configured, else an inline CID attachment, else None."""
        url = getattr(settings, "LOGO_URL", None)
        if url and str(url).startswith(("http://", "https://")):
            return {"type": "url", "value": url}

        f = _load_logo_file()
        if f:
            return {"type": "cid", "cid": LOGO_CID, "mime_type": f["mime_type"], "data": f["data"]}

        logger.warning("No email logo: set LOGO_URL or put the file at app/static/logo.png")
        return None

    @staticmethod
    def template_vars(logo_info: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        """Only ONE of these is ever set, and never a data: URI."""
        if not logo_info:
            return {"logo_url": None, "logo_cid": None}
        if logo_info["type"] == "url":
            return {"logo_url": logo_info["value"], "logo_cid": None}
        return {"logo_url": None, "logo_cid": logo_info["cid"]}