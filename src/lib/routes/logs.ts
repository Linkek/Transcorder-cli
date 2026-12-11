import { Router } from 'express';
import { getLogEntries, subscribeToLogs } from '../logger.js';

export function logRoutes(): Router {
  const router = Router();

  /** Get recent log entries (polling fallback). Optional search filter. */
  router.get('/logs', (req, res) => {
    const afterId = parseInt(req.query.after as string) || 0;
    const limit = parseInt(req.query.limit as string) || 200;
    const search = (req.query.search as string) || '';
    if (search) {
      // Fetch more entries to account for filtering, then trim to limit
      let entries = getLogEntries(afterId, limit * 5);
      const term = search.toLowerCase();
      entries = entries.filter(e => e.message.toLowerCase().includes(term));
      res.json(entries.slice(-limit));
    } else {
      res.json(getLogEntries(afterId, limit));
    }
  });

  /** SSE stream of log entries in real-time. */
  router.get('/logs/stream', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write('\n');

    // Send recent history first
    const recent = getLogEntries(0, 200);
    for (const entry of recent) {
      res.write(`data: ${JSON.stringify(entry)}\n\n`);
    }

    // Subscribe to new entries
    const unsubscribe = subscribeToLogs((entry) => {
      res.write(`data: ${JSON.stringify(entry)}\n\n`);
    });

    // Keep-alive ping every 30s
    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 30000);

    req.on('close', () => {
      unsubscribe();
      clearInterval(keepAlive);
    });
  });

  return router;
}
