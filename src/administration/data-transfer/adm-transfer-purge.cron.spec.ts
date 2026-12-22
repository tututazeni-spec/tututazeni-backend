import { AdmTransferPurgeCron } from './adm-transfer-purge.cron';
import type { AdmDataTransferService } from './adm-data-transfer.service';

describe('AdmTransferPurgeCron', () => {
  it('devolve o nº de trabalhos limpos', async () => {
    const svc = {
      purgeExpired: jest.fn().mockResolvedValue(3),
    } as unknown as AdmDataTransferService;
    await expect(new AdmTransferPurgeCron(svc).daily()).resolves.toBe(3);
  });

  it('não propaga falhas (o agendador não pode cair)', async () => {
    const svc = {
      purgeExpired: jest.fn().mockRejectedValue(new Error('x')),
    } as unknown as AdmDataTransferService;
    await expect(new AdmTransferPurgeCron(svc).daily()).resolves.toBe(0);
  });
});
