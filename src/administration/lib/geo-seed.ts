// src/administration/lib/geo-seed.ts
// Catálogo geográfico inicial (§20.4): países SADC/CPLP + 21 províncias de Angola (divisão de
// 2024) com a respetiva capital. Aplicado de forma idempotente por upsert na 1.ª leitura.

export interface SeedCountry {
  code: string;
  name: string;
  bloc: string | null;
}

export const SEED_COUNTRIES: readonly SeedCountry[] = [
  { code: 'AO', name: 'Angola', bloc: 'SADC,CPLP' },
  { code: 'MZ', name: 'Moçambique', bloc: 'SADC,CPLP' },
  { code: 'PT', name: 'Portugal', bloc: 'CPLP' },
  { code: 'BR', name: 'Brasil', bloc: 'CPLP' },
  { code: 'CV', name: 'Cabo Verde', bloc: 'CPLP' },
  { code: 'GW', name: 'Guiné-Bissau', bloc: 'CPLP' },
  { code: 'ST', name: 'São Tomé e Príncipe', bloc: 'CPLP' },
  { code: 'TL', name: 'Timor-Leste', bloc: 'CPLP' },
  { code: 'GQ', name: 'Guiné Equatorial', bloc: 'CPLP' },
  { code: 'ZA', name: 'África do Sul', bloc: 'SADC' },
  { code: 'NA', name: 'Namíbia', bloc: 'SADC' },
  { code: 'ZM', name: 'Zâmbia', bloc: 'SADC' },
  { code: 'ZW', name: 'Zimbabué', bloc: 'SADC' },
  { code: 'BW', name: 'Botsuana', bloc: 'SADC' },
  { code: 'CD', name: 'República Democrática do Congo', bloc: 'SADC' },
  { code: 'TZ', name: 'Tanzânia', bloc: 'SADC' },
  { code: 'MW', name: 'Maláui', bloc: 'SADC' },
  { code: 'LS', name: 'Lesoto', bloc: 'SADC' },
  { code: 'SZ', name: 'Essuatíni', bloc: 'SADC' },
  { code: 'MG', name: 'Madagáscar', bloc: 'SADC' },
  { code: 'MU', name: 'Maurícia', bloc: 'SADC' },
  { code: 'SC', name: 'Seicheles', bloc: 'SADC' },
  { code: 'KM', name: 'Comores', bloc: 'SADC' },
  { code: 'FR', name: 'França', bloc: null },
  { code: 'GB', name: 'Reino Unido', bloc: null },
  { code: 'US', name: 'Estados Unidos', bloc: null },
];

/** [província, capital] */
export const ANGOLA_PROVINCES: readonly (readonly [string, string])[] = [
  ['Bengo', 'Caxito'],
  ['Benguela', 'Benguela'],
  ['Bié', 'Cuito'],
  ['Cabinda', 'Cabinda'],
  ['Cuando', 'Mavinga'],
  ['Cubango', 'Menongue'],
  ['Cuanza Norte', "N'dalatando"],
  ['Cuanza Sul', 'Sumbe'],
  ['Cunene', 'Ondjiva'],
  ['Huambo', 'Huambo'],
  ['Huíla', 'Lubango'],
  ['Icolo e Bengo', 'Catete'],
  ['Luanda', 'Luanda'],
  ['Lunda Norte', 'Dundo'],
  ['Lunda Sul', 'Saurimo'],
  ['Malanje', 'Malanje'],
  ['Moxico', 'Luena'],
  ['Moxico Leste', 'Cazombo'],
  ['Namibe', 'Moçâmedes'],
  ['Uíge', 'Uíge'],
  ['Zaire', "M'banza Kongo"],
];
