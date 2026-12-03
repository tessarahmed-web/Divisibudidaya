// Alamat Web App Google Apps Script (Deploy > Aplikasi web > URL yang berakhiran /exec).
// Bisa juga diisi lewat Environment Variable VITE_GAS_URL di Vercel.
export const GAS_URL: string =
  import.meta.env.VITE_GAS_URL || "https://script.google.com/macros/s/AKfycbxDnIoz_ggNCXjSvQ-uMGOMV-epPw67ZRAhjJbfIWAW7nHa4l2q4YoXTthAtvnkWOIUmw/exec";
