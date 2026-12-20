type Fields = Record<string, unknown>;

const write = (level: string, message: string, fields: Fields = {}) => {
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, message, ...fields })}\n`);
};

/** Structured JSON logs, one line per event, ready for any log collector. */
export const logger = {
  info: (message: string, fields?: Fields) => write('info', message, fields),
  error: (message: string, fields?: Fields) => write('error', message, fields),
};
