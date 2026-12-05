'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/providers/i18n-provider';
import {
  buildSeedTasks,
  clearTasks,
  loadTasks,
  newTaskId,
  saveTasks,
  TASKS_STORAGE_KEY,
  type CoordinationTask,
  type CoordinationTaskStatus,
  type TaskComment,
  type TaskDraft,
} from './model';

/**
 * Coordination tasks are kept in this browser because the current deployment has no
 * tasks endpoint. The `storage` listener keeps tabs of the same browser in sync.
 */
export function useCoordinationTasks() {
  const { locale, t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const [tasks, setTasks] = useState<CoordinationTask[] | null>(null);

  useEffect(() => {
    const stored = loadTasks();
    if (stored) {
      setTasks(stored);
    } else {
      const seeded = buildSeedTasks(tRef.current);
      setTasks(seeded);
      saveTasks(seeded);
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key === TASKS_STORAGE_KEY) setTasks(loadTasks() ?? []);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Examples are generated text, so regenerate them when the language changes —
  // but only while every task is still an untouched sample.
  const localeRef = useRef(locale);
  useEffect(() => {
    if (localeRef.current === locale) return;
    localeRef.current = locale;
    setTasks((current) => {
      if (!current || current.length === 0 || !current.every((task) => task.sample)) return current;
      const reseeded = buildSeedTasks(t);
      saveTasks(reseeded);
      return reseeded;
    });
  }, [locale, t]);

  const commit = useCallback((update: (current: CoordinationTask[]) => CoordinationTask[]) => {
    setTasks((current) => {
      const next = update(current ?? []);
      saveTasks(next);
      return next;
    });
  }, []);

  const createTask = useCallback(
    (draft: TaskDraft, author: string) => {
      const now = new Date().toISOString();
      const task: CoordinationTask = {
        ...draft,
        id: newTaskId(),
        title: draft.title.trim(),
        description: draft.description.trim(),
        owner: draft.owner.trim(),
        createdAt: now,
        updatedAt: now,
        createdBy: author,
        comments: [],
        sample: false,
      };
      commit((current) => [task, ...current]);
      return task;
    },
    [commit],
  );

  const updateTask = useCallback(
    (id: string, patch: Partial<TaskDraft>) => {
      commit((current) =>
        current.map((task) =>
          task.id === id
            ? {
                ...task,
                ...patch,
                title: patch.title !== undefined ? patch.title.trim() : task.title,
                description: patch.description !== undefined ? patch.description.trim() : task.description,
                owner: patch.owner !== undefined ? patch.owner.trim() : task.owner,
                updatedAt: new Date().toISOString(),
                sample: false,
              }
            : task,
        ),
      );
    },
    [commit],
  );

  const moveTask = useCallback(
    (id: string, status: CoordinationTaskStatus) => {
      commit((current) =>
        current.map((task) => (task.id === id ? { ...task, status, updatedAt: new Date().toISOString(), sample: false } : task)),
      );
    },
    [commit],
  );

  const addComment = useCallback(
    (id: string, body: string, author: string) => {
      const text = body.trim();
      if (!text) return;
      const comment: TaskComment = {
        id: newTaskId('comment'),
        author,
        body: text,
        createdAt: new Date().toISOString(),
      };
      commit((current) =>
        current.map((task) =>
          task.id === id
            ? { ...task, comments: [...task.comments, comment], updatedAt: comment.createdAt, sample: false }
            : task,
        ),
      );
    },
    [commit],
  );

  const removeTask = useCallback(
    (id: string) => commit((current) => current.filter((task) => task.id !== id)),
    [commit],
  );

  const removeSamples = useCallback(() => commit((current) => current.filter((task) => !task.sample)), [commit]);

  const clearAll = useCallback(() => {
    clearTasks();
    setTasks([]);
  }, []);

  return { tasks, createTask, updateTask, moveTask, addComment, removeTask, removeSamples, clearAll };
}
