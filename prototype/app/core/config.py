from functools import lru_cache
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Hisaab AI Backend"
    app_env: str = "development"
    debug: bool = True
    timezone: str = "Asia/Kolkata"
    database_url: str = "sqlite:///./hisaab_ai.db"
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000,http://127.0.0.1:8080"

    # AI / LLM
    llm_provider: str = "gemini"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    google_genai_use_vertexai: bool = False
    google_cloud_project: str = ""
    google_cloud_location: str = "us-central1"

    # Meta WhatsApp Cloud API
    whatsapp_api_version: str = "v21.0"
    whatsapp_phone_number_id: str = ""
    whatsapp_access_token: str = ""
    whatsapp_verify_token: str = "hisaab_ai_verify_token"
    whatsapp_app_secret: str = ""

    # Twilio WhatsApp Sandbox / Business API
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_whatsapp_from: str = "whatsapp:+14155238886"
    twilio_poll_enabled: bool = True
    twilio_poll_interval_seconds: float = 2.5

    # Payment
    payment_provider: str = "simulated_paytm"
    paytm_merchant_id: str = "HISAAB_DEMO_MID"
    paytm_merchant_key: str = "demo_merchant_key_change_in_prod"
    public_base_url: str = "http://127.0.0.1:8000"

    @property
    def cors_origin_list(self) -> List[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def vertex_ai_configured(self) -> bool:
        return (
            self.google_genai_use_vertexai
            and bool(self.google_cloud_project.strip())
            and bool(self.google_cloud_location.strip())
        )

    @property
    def ai_mode(self) -> str:
        if self.llm_provider.lower() == "gemini" and (
            bool(self.gemini_api_key.strip()) or self.vertex_ai_configured
        ):
            return "gemini"
        return "deterministic_fallback"

    @property
    def whatsapp_live_enabled(self) -> bool:
        return bool(
            (self.whatsapp_phone_number_id.strip() and self.whatsapp_access_token.strip())
            or self.twilio_live_enabled
        )

    @property
    def twilio_live_enabled(self) -> bool:
        return bool(self.twilio_account_sid.strip() and self.twilio_auth_token.strip())


@lru_cache
def get_settings() -> Settings:
    return Settings()
