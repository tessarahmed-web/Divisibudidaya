// Alamat Web App Google Apps Script (Deploy > Aplikasi web > URL yang berakhiran /exec).
// Bisa juga diisi lewat Environment Variable VITE_GAS_URL di Vercel.
export const GAS_URL: string =
  import.meta.env.VITE_GAS_URL || "TEMPEL_URL_APPS_SCRIPT_DI_SINI";
