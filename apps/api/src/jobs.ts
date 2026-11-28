import { createHmac, timingSafeEqual } from 'node:crypto';
import express, { type RequestHandler } from 'express';
import { ThumbnailJobs, JobError } from '@cloud-platform/jobs';
import type { ProjectRepository } from '@cloud-platform/platform';
import { ZodError } from 'zod';

export const projectToken = (key: string, project: string) =>
  createHmac('sha256', key)
    .update('jobs/v1/' + project)
    .digest('base64url');
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function jobRoutes(repository: ProjectRepository, secret: string, guard: RequestHandler) {
  const router = express.Router({ mergeParams: true });
  const jobs = new ThumbnailJobs();
  router.use(async (req, res, next) => {
    const project = (req.params as { id: string }).id;
    if (!uuid.test(project)) {
      res.sendStatus(404);
      return;
    }
    const p = await repository.get(project);
    if (!p || p.project.deletedAt) {
      res.sendStatus(404);
      return;
    }
    const header = req.get('authorization');
    if (!header) return guard(req, res, next);
    const actual = Buffer.from(header),
      expected = Buffer.from('Bearer ' + projectToken(secret, project));
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      res.sendStatus(403);
      return;
    }
    next();
  });
  router.post('/', async (req, res) => {
    try {
      res.status(201).json(await jobs.submit((req.params as { id: string }).id, req.body));
    } catch (e) {
      if (e instanceof ZodError || e instanceof JobError) {
        res.status(e instanceof JobError ? e.code : 400).json({ error: { message: e.message } });
        return;
      }
      throw e;
    }
  });
  router.get('/', async (req, res) => {
    const cursor = req.query.cursor;
    if (cursor !== undefined && (typeof cursor !== 'string' || !uuid.test(cursor))) {
      res.sendStatus(400);
      return;
    }
    res.json(await jobs.list((req.params as { id: string }).id, cursor));
  });
  router.use('/:jobId', async (req, res, next) => {
    if (!uuid.test(req.params.jobId)) {
      res.sendStatus(404);
      return;
    }
    const key = { projectId: (req.params as unknown as { id: string }).id, id: req.params.jobId };
    const job = await jobs.get(key);
    if (!job) {
      res.sendStatus(404);
      return;
    }
    if (req.method === 'GET' && req.path === '/') {
      res.json(await jobs.view(job));
      return;
    }
    if (req.method === 'POST' && req.path === '/dispatch') {
      await jobs.dispatch(key);
      res.status(202).json({ id: key.id });
      return;
    }
    next();
  });
  return router;
}
