import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { IsHttpsUrl } from '../../common/validators/is-https-url.decorator';
import { PLATFORM_CURRENCIES } from '../currencies';

export class SuggestRateDto {
  @ApiProperty({ enum: PLATFORM_CURRENCIES })
  @IsIn(PLATFORM_CURRENCIES)
  quote!: string;
}

export class RateSourceDto {
  @IsString()
  @MaxLength(300)
  title!: string;

  @IsHttpsUrl()
  @MaxLength(2000)
  url!: string; // file-url-exempt: ligação para a fonte da taxa, não é um ficheiro
}

export class ConfirmRateDto {
  @ApiProperty({ enum: PLATFORM_CURRENCIES })
  @IsIn(PLATFORM_CURRENCIES)
  quote!: string;

  @ApiProperty({ description: '1 unidade da moeda da plataforma = rate unidades de quote' })
  @IsNumber()
  @IsPositive()
  rate!: number;

  @ApiProperty()
  @IsDateString()
  rateDate!: string;

  @ApiProperty({ enum: ['AI', 'MANUAL'] })
  @IsIn(['AI', 'MANUAL'])
  source!: 'AI' | 'MANUAL';

  @ApiPropertyOptional({ type: [RateSourceDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => RateSourceDto)
  sources?: RateSourceDto[];
}
