import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CostEntryService } from './cost-entry.service';
import { CreateCostEntryDto } from './roi-impact.dto';

describe('CostEntryService — subcategoria manual', () => {
  const costEntry = {
    create: jest.fn(({ data }) => data),
    update: jest.fn(({ data }) => data),
    findUnique: jest.fn(),
  };
  const prisma = { costEntry, read: { costEntry } };
  const service = new CostEntryService(prisma as never, {} as never);
  const base = { initiativeType: 'FORMACAO', amount: 100 };

  beforeEach(() => jest.clearAllMocks());

  const invalidFields = async (body: object) =>
    (await validate(plainToInstance(CreateCostEntryDto, body))).map(e => e.property);

  it('exige nome e categoria quando a subcategoria é manual', async () => {
    await expect(invalidFields({ ...base, subCategory: 'OUTRA' })).resolves.toEqual(
      expect.arrayContaining(['category', 'customSubCategory']),
    );
    await expect(
      invalidFields({
        ...base,
        subCategory: 'OUTRA',
        category: 'INDIRETO',
        customSubCategory: '   ',
      }),
    ).resolves.toContain('customSubCategory');
  });

  it('não exige nome nem categoria numa subcategoria da lista', async () => {
    await expect(invalidFields({ ...base, subCategory: 'CERTIFICACAO' })).resolves.toEqual([]);
  });

  it('guarda o texto e a categoria escolhida', async () => {
    const data = await service.create(
      {
        ...base,
        subCategory: 'OUTRA',
        category: 'OPORTUNIDADE',
        customSubCategory: 'Coffee break',
      } as never,
      1,
    );
    expect(data).toMatchObject({ category: 'OPORTUNIDADE', customSubCategory: 'Coffee break' });
  });

  it('ignora categoria e texto enviados com uma subcategoria da lista', async () => {
    const data = await service.create(
      {
        ...base,
        subCategory: 'CERTIFICACAO',
        category: 'OPORTUNIDADE',
        customSubCategory: 'x',
      } as never,
      1,
    );
    expect(data).toMatchObject({ category: 'DIRETO', customSubCategory: null });
  });

  it('update para subcategoria da lista limpa o texto manual', async () => {
    costEntry.findUnique.mockResolvedValue({
      subCategory: 'OUTRA',
      category: 'OPORTUNIDADE',
      customSubCategory: 'Coffee break',
    });
    const data = await service.update(1, { subCategory: 'CERTIFICACAO' } as never);
    expect(data).toMatchObject({ category: 'DIRETO', customSubCategory: null });
  });

  it('update de outro campo mantém a subcategoria manual', async () => {
    costEntry.findUnique.mockResolvedValue({
      subCategory: 'OUTRA',
      category: 'OPORTUNIDADE',
      customSubCategory: 'Coffee break',
    });
    const data = await service.update(1, { amount: 5 });
    expect(data).toMatchObject({ category: 'OPORTUNIDADE', customSubCategory: 'Coffee break' });
  });

  it('update para manual sem nome é recusado', async () => {
    costEntry.findUnique.mockResolvedValue({
      subCategory: 'CERTIFICACAO',
      category: 'DIRETO',
      customSubCategory: null,
    });
    await expect(service.update(1, { subCategory: 'OUTRA' } as never)).rejects.toThrow(
      BadRequestException,
    );
  });
});
