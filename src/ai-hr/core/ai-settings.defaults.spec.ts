import { AiFeature } from '@prisma/client';
import { AiSettingsService } from './ai-settings.service';

describe('AiSettingsService.listFeatures — activação por defeito', () => {
  it('só Documentos e Recrutamento arrancam activas num tenant sem configuração', async () => {
    const prisma = { aiFeatureConfig: { findMany: jest.fn(async () => []) } };
    const svc = new AiSettingsService(prisma as never, {} as never);
    const all = await svc.listFeatures('t1');
    const on = all.filter(f => f.enabled).map(f => f.feature);
    expect(on.sort()).toEqual([AiFeature.DOCUMENTS, AiFeature.RECRUITMENT].sort());
  });

  it('uma configuração gravada manda sobre o defeito (o admin pode desligar)', async () => {
    const prisma = {
      aiFeatureConfig: {
        findMany: jest.fn(async () => [{ feature: AiFeature.DOCUMENTS, enabled: false }]),
      },
    };
    const svc = new AiSettingsService(prisma as never, {} as never);
    const docs = (await svc.getFeature(AiFeature.DOCUMENTS, 't1'))!;
    expect(docs.enabled).toBe(false);
  });
});
