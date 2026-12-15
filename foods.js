// ARES GYM — base de alimentos, trocas equivalentes e lista de compras (Fase 3)
// Valores médios de referência por 100 g (tabelas tipo TACO/USDA), para
// estimativa de troca — não substituem rótulo nem prescrição profissional.
// group: 'protein' troca mantendo proteína · 'energy' mantendo kcal/carbo ·
// 'fat' mantendo kcal · 'mixed' mantendo kcal.
// unit: porção típica [rótulo singular, gramas] para mostrar em unidades.
export const FOODS = [
  // proteínas
  { id: 'frango', name: 'Peito de frango grelhado', group: 'protein', kcal: 165, p: 31, c: 0, f: 3.6, unit: ['filé médio', 150], aliases: ['frango', 'peito de frango'] },
  { id: 'patinho', name: 'Carne moída (patinho)', group: 'protein', kcal: 219, p: 26, c: 0, f: 12, aliases: ['carne moida', 'patinho', 'carne bovina', 'bife'] },
  { id: 'ovo', name: 'Ovo cozido/mexido', group: 'protein', kcal: 143, p: 13, c: 1, f: 10, unit: ['ovo', 50], aliases: ['ovo', 'ovos', 'ovo cozido', 'ovo mexido', 'ovos mexidos'] },
  { id: 'whey', name: 'Whey protein', group: 'protein', kcal: 400, p: 80, c: 8, f: 5, unit: ['scoop', 30], aliases: ['whey', 'whey protein'] },
  { id: 'atum', name: 'Atum em água (lata)', group: 'protein', kcal: 116, p: 26, c: 0, f: 1, unit: ['lata', 120], aliases: ['atum'] },
  { id: 'tilapia', name: 'Tilápia grelhada', group: 'protein', kcal: 128, p: 26, c: 0, f: 2.7, unit: ['filé médio', 150], aliases: ['tilapia', 'peixe'] },
  { id: 'iogurte', name: 'Iogurte natural/grego', group: 'protein', kcal: 97, p: 9, c: 4, f: 5, unit: ['pote', 170], aliases: ['iogurte', 'iogurte grego', 'iogurte natural'] },
  { id: 'leite', name: 'Leite integral', group: 'mixed', kcal: 61, p: 3.2, c: 4.8, f: 3.3, unit: ['copo', 200], aliases: ['leite'] },
  { id: 'queijo', name: 'Queijo minas/mussarela', group: 'mixed', kcal: 280, p: 18, c: 3, f: 21, unit: ['fatia', 30], aliases: ['queijo', 'queijo minas', 'mussarela', 'queijo mussarela'] },
  { id: 'tofu', name: 'Tofu', group: 'protein', kcal: 76, p: 8, c: 2, f: 4.8, aliases: ['tofu'] },
  { id: 'presunto', name: 'Presunto/peito de peru fatiado', group: 'protein', kcal: 145, p: 16, c: 3, f: 8, unit: ['fatia', 20], aliases: ['presunto', 'peito de peru'] },
  // energia (carbo)
  { id: 'arroz', name: 'Arroz branco cozido', group: 'energy', kcal: 130, p: 2.5, c: 28, f: 0.3, aliases: ['arroz', 'arroz branco'] },
  { id: 'arroz-integral', name: 'Arroz integral cozido', group: 'energy', kcal: 124, p: 2.6, c: 26, f: 1, aliases: ['arroz integral'] },
  { id: 'batata', name: 'Batata inglesa cozida', group: 'energy', kcal: 87, p: 2, c: 20, f: 0.1, unit: ['batata média', 150], aliases: ['batata', 'batata inglesa'] },
  { id: 'batata-doce', name: 'Batata-doce cozida', group: 'energy', kcal: 90, p: 1.6, c: 21, f: 0.1, unit: ['batata média', 150], aliases: ['batata doce', 'batata-doce'] },
  { id: 'mandioca', name: 'Mandioca/aipim cozido', group: 'energy', kcal: 125, p: 0.6, c: 30, f: 0.3, aliases: ['mandioca', 'aipim', 'macaxeira'] },
  { id: 'macarrao', name: 'Macarrão cozido', group: 'energy', kcal: 158, p: 5.8, c: 31, f: 0.9, aliases: ['macarrao', 'massa', 'espaguete'] },
  { id: 'pao-frances', name: 'Pão francês', group: 'energy', kcal: 300, p: 8, c: 58, f: 3.1, unit: ['pão', 50], aliases: ['pao frances', 'paozinho'] },
  { id: 'pao-forma', name: 'Pão de forma integral', group: 'energy', kcal: 247, p: 9, c: 41, f: 4.2, unit: ['fatia', 25], aliases: ['pao de forma', 'pao integral', 'pao'] },
  { id: 'tapioca', name: 'Tapioca (goma)', group: 'energy', kcal: 240, p: 0.5, c: 60, f: 0, unit: ['tapioca média', 60], aliases: ['tapioca'] },
  { id: 'aveia', name: 'Aveia em flocos', group: 'energy', kcal: 389, p: 17, c: 66, f: 7, unit: ['colher de sopa', 15], aliases: ['aveia'] },
  { id: 'banana', name: 'Banana', group: 'energy', kcal: 89, p: 1.1, c: 23, f: 0.3, unit: ['banana média', 100], aliases: ['banana'] },
  { id: 'maca', name: 'Maçã', group: 'energy', kcal: 52, p: 0.3, c: 14, f: 0.2, unit: ['maçã média', 130], aliases: ['maca'] },
  { id: 'feijao', name: 'Feijão cozido', group: 'energy', kcal: 77, p: 4.8, c: 14, f: 0.5, aliases: ['feijao'] },
  { id: 'lentilha', name: 'Lentilha cozida', group: 'energy', kcal: 116, p: 9, c: 20, f: 0.4, aliases: ['lentilha'] },
  { id: 'granola', name: 'Granola', group: 'energy', kcal: 471, p: 10, c: 64, f: 20, unit: ['colher de sopa', 15], aliases: ['granola'] },
  // gorduras
  { id: 'azeite', name: 'Azeite de oliva', group: 'fat', kcal: 884, p: 0, c: 0, f: 100, unit: ['colher de sopa', 13], aliases: ['azeite'] },
  { id: 'pasta-amendoim', name: 'Pasta de amendoim', group: 'fat', kcal: 588, p: 25, c: 20, f: 50, unit: ['colher de sopa', 16], aliases: ['pasta de amendoim'] },
  { id: 'abacate', name: 'Abacate', group: 'fat', kcal: 160, p: 2, c: 9, f: 15, unit: ['abacate médio', 150], aliases: ['abacate'] },
  { id: 'castanha', name: 'Castanhas/nozes', group: 'fat', kcal: 607, p: 15, c: 21, f: 54, unit: ['punhado', 30], aliases: ['castanha', 'castanhas', 'nozes', 'amendoim'] },
];
export const foodById = id => FOODS.find(f => f.id === id) || null;
export const normFood = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

// Acha o alimento da base citado num texto livre ("150g de frango grelhado").
// Vence o alias mais longo, para "arroz integral" não virar "arroz".
export function findFood(text) {
  const t = ' ' + normFood(text) + ' ';
  let best = null, bestLen = 0;
  for (const f of FOODS) for (const a of f.aliases) {
    if (t.includes(' ' + a + ' ') || t.includes(' ' + a + 's ')) { if (a.length > bestLen) { best = f; bestLen = a.length } }
  }
  return best;
}
const numBR = s => { const v = parseFloat(String(s).replace(',', '.')); return isFinite(v) ? v : 0 };
// Interpreta a quantidade de um item da dieta: gramas/ml explícitos, unidades
// ("2 ovos", "1 fatia de pão"), colheres ou a porção típica como estimativa.
export function parseItem(text) {
  const raw = String(text || '').trim(), t = normFood(raw), food = findFood(raw);
  if (!food) return { food: null, grams: 0, estimated: false, raw };
  let m = t.match(/(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l)\b/);
  if (m) { const v = numBR(m[1]); return { food, grams: Math.round(m[2] === 'kg' || m[2] === 'l' ? v * 1000 : v), estimated: false, raw } }
  m = t.match(/(\d+(?:[.,]\d+)?)\s*colher/);
  if (m) { const per = food.unit && /colher/.test(food.unit[0]) ? food.unit[1] : 25; return { food, grams: Math.round(numBR(m[1]) * per), estimated: true, raw } }
  m = t.match(/^(\d+(?:[.,]\d+)?)\b/);
  if (m && food.unit) return { food, grams: Math.round(numBR(m[1]) * food.unit[1]), estimated: true, raw };
  if (food.unit) return { food, grams: food.unit[1], estimated: true, raw };
  return { food, grams: 100, estimated: true, raw };
}
export const macrosOf = (food, grams) => {
  const k = grams / 100;
  return { kcal: Math.round(food.kcal * k), p: Math.round(food.p * k * 10) / 10, c: Math.round(food.c * k * 10) / 10, f: Math.round(food.f * k * 10) / 10 };
};
// Equivalentes: mesma família, quantidade calculada para manter proteína
// (fontes de proteína) ou calorias (energia/gordura/mistos).
export function equivalents(food, grams, limit = 6) {
  if (!food || !(grams > 0)) return [];
  const base = macrosOf(food, grams), byProtein = food.group === 'protein';
  const target = byProtein ? base.p : base.kcal;
  return FOODS.filter(f => f.id !== food.id && f.group === food.group)
    .map(f => {
      const per = byProtein ? f.p : f.kcal;
      if (!(per > 0)) return null;
      const g = Math.round(target / per * 100 / 5) * 5; // arredonda de 5 em 5 g
      if (g < 5 || g > 1500) return null;
      const units = f.unit ? Math.round(g / f.unit[1] * 10) / 10 : 0;
      return { food: f, grams: g, units, unitLabel: f.unit ? f.unit[0] : '', macros: macrosOf(f, g), byProtein };
    }).filter(Boolean)
    .sort((a, b) => Math.abs(a.grams - grams) - Math.abs(b.grams - grams))
    .slice(0, limit);
}
export const qtyText = eq => eq.units >= 0.5 && eq.units <= 12
  ? eq.grams + ' g (≈ ' + String(eq.units).replace('.', ',') + ' × ' + eq.unitLabel + ')'
  : eq.grams + ' g';
// Lista de compras: agrupa itens repetidos das refeições, somando gramas
// quando reconhecíveis; itens livres entram pelo texto, com contagem.
export function shoppingList(meals) {
  const map = new Map();
  for (const meal of meals || []) for (const item of meal.items || []) {
    const p = parseItem(item);
    if (p.food) {
      const cur = map.get(p.food.id) || { key: p.food.id, label: p.food.name, grams: 0, count: 0, estimated: false };
      cur.grams += p.grams; cur.count++; cur.estimated = cur.estimated || p.estimated;
      map.set(p.food.id, cur);
    } else {
      const key = 'txt:' + normFood(item);
      if (!key.slice(4)) continue;
      const cur = map.get(key) || { key, label: String(item).trim(), grams: 0, count: 0, estimated: false };
      cur.count++; map.set(key, cur);
    }
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
    .map(x => ({ ...x, detail: x.grams ? (x.estimated ? '≈ ' : '') + x.grams + ' g/dia' + (x.count > 1 ? ' · em ' + x.count + ' refeições' : '') : (x.count > 1 ? x.count + '× no dia' : '1× no dia') }));
}
export const shoppingText = (items, checked) =>
  '🛒 Lista de compras — ARES GYM\n' + items.map(i => (checked.has(i.key) ? '☑ ' : '☐ ') + i.label + ' — ' + i.detail).join('\n');
