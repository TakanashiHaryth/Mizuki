/** Persistent lifecycle tracking for every expensive media command. */

import { QueryResultRow } from 'pg';
import { getPool } from '../db';

export type MediaJobType =
  | 'sticker_to_image'
  | 'image_to_sticker'
  | 'gif_to_video'
  | 'video_to_gif'
  | 'status'
  | 'youtube_download'
  | 'tiktok_download'
  | 'instagram_download'
  | 'x_download';

export type MediaJobStatus = 'pending' | 'processing' | 'done' | 'failed';

export async function createMediaJob(userId: number, jobType: MediaJobType): Promise<number> {
  const { rows } = await getPool().query<{ id: number } & QueryResultRow>(
    `INSERT INTO media_jobs (user_id, job_type, status)
     VALUES ($1, $2, 'pending') RETURNING id`,
    [userId, jobType]
  );
  return rows[0].id;
}

export async function setMediaJobStatus(id: number, status: MediaJobStatus): Promise<void> {
  await getPool().query('UPDATE media_jobs SET status = $1 WHERE id = $2', [status, id]);
}
