// Smoke test contra a BD de DESENVOLVIMENTO (innova_dev): carrega o .env normal, não o .env.test.
import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env'), override: true, quiet: true } as never);

// O login em desenvolvimento tem limite de 5/min por IP e o smoke faz 6 logins: relaxa só o limite.
process.env.NODE_ENV = 'test';
