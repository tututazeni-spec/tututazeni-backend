import type { ReportCategory } from '@prisma/client';
import type { Role } from '../../auth/enums/role.enum';
import type { CurrentUserData } from '../../common/types/current-user';
import type { TabularBody } from './tabular';

/** Categoria mostrada na Central (mais fina que o enum `ReportCategory` gravado). */
export type CatalogCategory =
  | 'HR'
  | 'LEARNING'
  | 'PERFORMANCE'
  | 'TALENT'
  | 'ENGAGEMENT'
  | 'COMPLIANCE'
  | 'OPERATIONAL'
  | 'PAYROLL'
  | 'ATTENDANCE'
  | 'LEAVE'
  | 'RECRUITMENT'
  | 'HEALTH_SAFETY'
  | 'LABOUR'
  | 'SERVICE_DESK'
  | 'PLANNING'
  | 'ROI'
  | 'REGULATORY';

export interface CatalogFilters {
  from: Date;
  to: Date;
  departmentId?: number;
}

export interface CatalogEntry {
  key: string;
  name: string;
  description: string;
  category: CatalogCategory;
  saveCategory: ReportCategory;
  roles: readonly Role[];
  /** O relatório de origem aceita filtrar por departamento. */
  byDepartment?: boolean;
  run(user: CurrentUserData, f: CatalogFilters): Promise<TabularBody>;
}
