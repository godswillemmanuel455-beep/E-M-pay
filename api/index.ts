import type { IncomingMessage, ServerResponse } from 'http';
import { getExpressApp } from '../server.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const app = await getExpressApp();
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        res.off('finish', done);
        res.off('close', done);
        resolve();
      };
      res.once('finish', done);
      res.once('close', done);

      app(req as unknown as Parameters<typeof app>[0], res as unknown as Parameters<typeof app>[1], (err?: unknown) => {
        if (!res.headersSent) {
          res.statusCode = err ? 500 : 404;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: err ? 'Internal server error. Please try again.' : 'API endpoint not found.',
            })
          );
        } else if (!res.writableEnded) {
          res.end();
        }
        done();
      });
    });
  } catch (err) {
    console.error('[VERCEL API BOOT ERROR]', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'Server initialization error. Check Vercel runtime logs and environment variables.',
        })
      );
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
