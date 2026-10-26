import { LOG_LEVEL, LS_LOG_LEVEL } from './constants';

type LogFn = (...args: unknown[]) => void;

export interface Logger {
  debug: LogFn;
  info: LogFn;
  warn: LogFn;
  error: LogFn;
}

function getLevel(): number {
  const stored = localStorage.getItem(LS_LOG_LEVEL);
  return stored !== null ? parseInt(stored) : LOG_LEVEL.INFO;
}

function createLogger(moduleName: string): Logger {
  const logAt = (level: number, args: unknown[]) => {
    if (level < getLevel()) return;
    const prefix = `[${moduleName}]`;
    const fn =
      level >= LOG_LEVEL.ERROR ? console.error
      : level >= LOG_LEVEL.WARN ? console.warn
      : level >= LOG_LEVEL.INFO ? console.info
      : console.log;
    fn(prefix, ...args);
  };
  return {
    debug: (...args) => logAt(LOG_LEVEL.DEBUG, args),
    info: (...args) => logAt(LOG_LEVEL.INFO, args),
    warn: (...args) => logAt(LOG_LEVEL.WARN, args),
    error: (...args) => logAt(LOG_LEVEL.ERROR, args),
  };
}

export const loggers = {
  core: createLogger('Core'),
  monitor: createLogger('Monitor'),
  api: createLogger('ApiBus'),
};

export function isDebugEnabled(): boolean {
  return parseInt(localStorage.getItem(LS_LOG_LEVEL) ?? '') === LOG_LEVEL.DEBUG;
}

export function setDebug(enabled: boolean): void {
  localStorage.setItem(LS_LOG_LEVEL, enabled ? String(LOG_LEVEL.DEBUG) : String(LOG_LEVEL.INFO));
  loggers.core.info(`调试模式: ${enabled ? '开 (刷新后仍生效)' : '关'}`);
}
