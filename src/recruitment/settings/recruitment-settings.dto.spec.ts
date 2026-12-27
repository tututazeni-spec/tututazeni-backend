import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateRecruitmentSettingsDto } from './recruitment-settings.dto';

// PNG 1x1 válido.
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const errorsFor = async (body: object) =>
  (await validate(plainToInstance(UpdateRecruitmentSettingsDto, body))).map(e => e.property);

describe('UpdateRecruitmentSettingsDto — imagens do portal', () => {
  it('aceita logótipo e banner carregados, e null para remover', async () => {
    expect(await errorsFor({ portalLogoUrl: PNG, portalBannerUrl: PNG })).toEqual([]);
    expect(await errorsFor({ portalLogoUrl: null, portalBannerUrl: null })).toEqual([]);
  });

  it('rejeita SVG e ficheiros que não são imagem', async () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`;
    const fake = `data:image/png;base64,${Buffer.from('não sou um png').toString('base64')}`;
    expect(await errorsFor({ portalLogoUrl: svg, portalBannerUrl: fake })).toEqual([
      'portalLogoUrl',
      'portalBannerUrl',
    ]);
  });
});
