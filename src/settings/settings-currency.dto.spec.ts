import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateOrganizationSettingsDto } from './settings.dto';

const errorsFor = (defaultCurrency: string) =>
  validate(plainToInstance(UpdateOrganizationSettingsDto, { defaultCurrency }));

describe('UpdateOrganizationSettingsDto.defaultCurrency', () => {
  it('aceita uma moeda da lista', async () => {
    expect(await errorsFor('USD')).toHaveLength(0);
  });

  it('recusa um código fora da lista', async () => {
    expect(await errorsFor('XYZ')).toHaveLength(1);
  });
});
