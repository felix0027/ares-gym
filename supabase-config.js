// ARES GYM — configuração do Supabase
// Preencha com os dados do seu projeto (Supabase > Settings > API).
// A chave pública (anon/publishable) pode ficar no front: quem protege os
// dados são as regras de segurança (RLS) do banco. NUNCA cole aqui a
// chave service_role — ela só vive no servidor (Edge Function).
export const supabaseConfig = {
  url: 'https://vvigvxmyaelsqtconhus.supabase.co',
  anonKey: 'sb_publishable_aFXiTWxjRhOKe_rur0i1Jw_jX-c_smm'      // chave anon / publishable
};
