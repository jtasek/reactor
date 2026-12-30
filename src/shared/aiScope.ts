/** Which workspace page an AI request targets, narrowing context, tools and help. */
export type AiScope = 'canvas' | 'data' | 'flow' | 'prototype';

export const AI_SCOPES: readonly AiScope[] = ['canvas', 'data', 'flow', 'prototype'];

export const isAiScope = (value: unknown): value is AiScope =>
    typeof value === 'string' && AI_SCOPES.includes(value as AiScope);
