import 'reflect-metadata';
import { runStandalone } from './bootstrap';
import { SchedulerModule } from './scheduler.module';

runStandalone('scheduler', SchedulerModule);
