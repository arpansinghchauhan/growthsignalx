import 'reflect-metadata';
import { runStandalone } from './bootstrap';
import { WorkerModule } from './worker.module';

runStandalone('worker', WorkerModule);
