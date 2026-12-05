// Supabase-projektet för Zbstn: Project Settings → API Keys.
// Den publika nyckeln (publishable) är gjord för att ligga öppet. Datan skyddas
// av databasreglerna (RLS). Den hemliga nyckeln (secret) får aldrig ligga här.
window.ZB_CONFIG = {
  supabaseUrl: "https://xgimzultkppvlfkercvs.supabase.co",
  supabasePublishableKey: "sb_publishable_v1fPuRf8qc91ol_T2TbWww_SxxBmcwo",
  // Google-inloggningens OAuth-klient-id (typen Web application), se docs/google-drive.md. Id:t är publikt
  // och ger ingen åtkomst i sig. Tomt betyder att Drive-anslutningen inte är inställd än.
  googleClientId: "1061038125345-v3ou2qrqvco0nvcrf0ln5qh1s4bltlut.apps.googleusercontent.com"
};
