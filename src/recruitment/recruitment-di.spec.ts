// Os testes unitários fazem mock das dependências e o tsc não vê ciclos de importação:
// só a resolução real do Nest apanha este erro antes do arranque.
import { Test } from '@nestjs/testing';
import { CandidatesService } from './candidates/candidates.service';
import { ApplicationsService } from './applications/applications.service';
import { TalentPoolService } from './talent-pool/talent-pool.service';

describe('Recrutamento — injecção de dependências', () => {
  it('resolve o ciclo candidatos → candidaturas → banco de talentos', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [CandidatesService, ApplicationsService, TalentPoolService],
    })
      .useMocker(() => ({}))
      .compile();

    const talentPool = moduleRef.get(TalentPoolService);
    expect(Reflect.get(talentPool, 'candidates')).toBe(moduleRef.get(CandidatesService));
    await moduleRef.close();
  });
});
