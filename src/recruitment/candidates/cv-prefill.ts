// src/recruitment/candidates/cv-prefill.ts
// Pré-preenchimento do formulário "Novo candidato" a partir do texto de um CV. Determinístico
// (regras + expressões regulares): os dados pessoais do CV nunca saem do servidor para um modelo
// externo. O recrutador revê e corrige tudo antes de guardar — são só sugestões.

export interface CvPrefill {
  fullName?: string;
  email?: string;
  phone?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  residence?: string;
  headline?: string;
  yearsOfExperience?: number;
  academicLevel?: string;
  skills: string[];
  languages: string[];
}

const KNOWN_LANGUAGES = [
  'Português',
  'Inglês',
  'Francês',
  'Espanhol',
  'Alemão',
  'Italiano',
  'Mandarim',
  'Umbundu',
  'Kimbundu',
  'Kikongo',
];

const ACADEMIC_LEVELS: Array<[RegExp, string]> = [
  [/doutoramento|doutorado|\bphd\b/i, 'Doutoramento'],
  [/mestrado|\bmsc\b/i, 'Mestrado'],
  [/\bmba\b/i, 'MBA'],
  [/p[óo]s-?gradua[çc][ãa]o/i, 'Pós-graduação'],
  [/licenciatura|licenciado|licenciada/i, 'Licenciatura'],
  [/bacharelato|bacharel/i, 'Bacharelato'],
  [/t[ée]cnico-?profissional|curso t[ée]cnico/i, 'Curso técnico-profissional'],
  [/ensino m[ée]dio/i, 'Ensino médio'],
];

const SKILL_HEADING =
  /^(compet[êe]ncias|aptid[õo]es|habilidades|skills|conhecimentos|compet[êe]ncias t[ée]cnicas)\s*:?\s*$/i;
const ANY_HEADING =
  /^(experi[êe]ncia|forma[çc][ãa]o|educa[çc][ãa]o|idiomas|l[íi]nguas|refer[êe]ncias|perfil|resumo|objetivo|contactos?|dados pessoais|certifica[çc][õo]es|cursos|hobbies|interesses)\b.*:?\s*$/i;

const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();

function guessName(lines: string[]): string | undefined {
  for (const raw of lines.slice(0, 8)) {
    const line = clean(raw);
    if (!line || /[@\d:/]/.test(line)) continue;
    if (/curr[íi]culo|curriculum|\bcv\b|resumo|perfil|contactos?/i.test(line)) continue;
    const words = line.split(' ');
    if (words.length < 2 || words.length > 6) continue;
    if (!words.every(w => /^[A-ZÀ-Ý][\p{L}'’.-]*$|^(d[aeo]s?|e)$/u.test(w))) continue;
    return line;
  }
  return undefined;
}

export function prefillFromCvText(text: string): CvPrefill {
  const lines = text.split(/\r?\n/);
  const out: CvPrefill = { skills: [], languages: [] };

  out.fullName = guessName(lines);
  out.email = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(text)?.[0].toLowerCase();

  const phone = /(\+\d{1,3}[\s.-]?)?(?:\(?\d{2,3}\)?[\s.-]?)?\d{3}[\s.-]?\d{3}[\s.-]?\d{3}\b/.exec(
    text,
  );
  if (phone) out.phone = clean(phone[0]);

  const urls = text.match(/(?:https?:\/\/|www\.)[^\s<>")]+/gi) ?? [];
  const normalize = (u: string) =>
    (u.startsWith('http') ? u : `https://${u}`).replace(/[.,;]+$/, '');
  const linkedin = urls.find(u => /linkedin\.com/i.test(u));
  if (linkedin) out.linkedinUrl = normalize(linkedin);
  const other = urls.find(u => !/linkedin\.com/i.test(u));
  if (other) out.portfolioUrl = normalize(other);

  const years =
    /(\d{1,2})\s*\+?\s*anos?\s+de\s+experi[êe]ncia/i.exec(text) ??
    /experi[êe]ncia\s+de\s+(\d{1,2})\s*\+?\s*anos?/i.exec(text);
  if (years) out.yearsOfExperience = Math.min(60, Number(years[1]));

  for (const [re, label] of ACADEMIC_LEVELS) {
    if (re.test(text)) {
      out.academicLevel = label;
      break;
    }
  }

  out.languages = KNOWN_LANGUAGES.filter(l =>
    new RegExp(`\\b${l.normalize('NFD').replace(/[\u0300-\u036f]/g, '')}\\b|\\b${l}\\b`, 'i').test(
      text,
    ),
  );

  // Competências: linhas a seguir ao título "Competências" até ao título seguinte.
  const start = lines.findIndex(l => SKILL_HEADING.test(clean(l)));
  if (start >= 0) {
    const found = new Set<string>();
    for (const raw of lines.slice(start + 1, start + 15)) {
      const line = clean(raw);
      if (!line) continue;
      if (ANY_HEADING.test(line) || SKILL_HEADING.test(line)) break;
      for (const part of line.split(/[,;•·|▪●\u2022]/)) {
        const skill = clean(part.replace(/^[-–*]\s*/, ''));
        if (skill.length >= 2 && skill.length <= 60) found.add(skill);
      }
    }
    out.skills = [...found].slice(0, 30);
  }

  const headline = lines
    .slice(1, 6)
    .map(clean)
    .find(l => l && l.length <= 80 && !/[@\d:/]/.test(l) && l !== out.fullName);
  if (headline) out.headline = headline;

  return out;
}
