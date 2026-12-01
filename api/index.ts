import type { IncomingMessage, ServerResponse } from 'http';
import { getExpressApp } from '../server';

let cachedApp: any = null;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!cachedApp) {
    cachedApp = await getExpressApp();
  }
  return cachedApp(req, res);
}
