/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_KIOSK_ELITE100_URL?: string;
  readonly VITE_KIOSK_PRODUCT_CATALOG_URL?: string;
  readonly VITE_KIOSK_SHOWER_PROGRAM_URL?: string;
  readonly VITE_KIOSK_LIVE_INVENTORY_URL?: string;
  readonly VITE_KIOSK_VISUALIZER_URL?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_BACKEND_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
