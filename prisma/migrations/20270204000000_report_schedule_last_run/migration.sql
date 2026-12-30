-- Agendamentos da Central de Relatórios: marca a última execução.
ALTER TABLE "ReportSchedule" ADD COLUMN "lastRunAt" TIMESTAMP(3);
