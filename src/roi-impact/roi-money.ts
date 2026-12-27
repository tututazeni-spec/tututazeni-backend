/** Montante em kwanzas, no formato dos cartões: 12800.5 → «12 800,50 Kz». */
export function formatKz(value: number): string {
  const [int, frac] = value.toFixed(2).split('.');
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')},${frac}\u00a0Kz`;
}
