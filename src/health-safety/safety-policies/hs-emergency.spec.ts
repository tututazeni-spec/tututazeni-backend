import { missingBrigadeRoles } from './hs-emergency.service';

describe('missingBrigadeRoles', () => {
  it('sem ninguém, faltam as quatro funções', () => {
    expect(missingBrigadeRoles([])).toEqual(['COORDINATOR', 'FIRE', 'FIRST_AID', 'EVACUATION']);
  });

  it('brigada completa não tem faltas', () => {
    expect(missingBrigadeRoles(['COORDINATOR', 'FIRE', 'FIRST_AID', 'EVACUATION'])).toEqual([]);
  });

  it('indica só as funções por cobrir', () => {
    expect(missingBrigadeRoles(['FIRE', 'EVACUATION'])).toEqual(['COORDINATOR', 'FIRST_AID']);
  });
});
