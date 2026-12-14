// ARES GYM — configuração do Supabase
// Preencha com os dados do seu projeto (Supabase > Settings > API).
// A chave pública (anon/publishable) pode ficar no front: quem protege os
// dados são as regras de segurança (RLS) do banco. NUNCA cole aqui a
// chave service_role — ela só vive no servidor (Edge Function).
export const supabaseConfig = {
  url: 'COLE_AQUI_A_URL_DO_PROJETO',        // ex.: https://abcdefgh.supabase.co
  anonKey: 'COLE_AQUI_A_CHAVE_PUBLICA'      // chave anon / publishable
};
