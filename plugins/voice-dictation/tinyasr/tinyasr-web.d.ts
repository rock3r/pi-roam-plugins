// Type declarations for the vendored, URL-patched tinyasr-web bundle (`tinyasr-web.js`).
// Source: tinyasr-web@0.1.0 (Apache-2.0), see NOTICE and LICENSE in this folder.

export interface Word {
	readonly text: string;
	readonly start: number;
	readonly end: number;
	readonly join?: boolean;
}

export interface Progress {
	readonly phase: "download" | "transcribe";
	readonly progress: number;
}

export interface TinyAsrError extends Error {
	readonly code: string;
}

export interface TranscribeOptions {
	readonly lang: string;
	readonly signal?: AbortSignal;
	readonly onProgress?: (progress: Progress) => void;
	readonly onWords?: (words: Word[]) => void;
	readonly paragraphs?: boolean;
	readonly beam?: number;
}

export interface Transcript {
	readonly text: string;
	readonly words: readonly Word[];
	readonly lang: string;
	readonly duration: number;
	readonly elapsed: number;
	readonly threads: number;
}

export interface Config {
	readonly modelBase?: string;
	readonly wasmBase?: string;
	readonly threads?: number;
}

export function configure(options: Config): void;
export function dispose(): void;
export function transcribe(
	source: Blob | ArrayBuffer | string | URL,
	options: TranscribeOptions,
): Promise<Transcript>;
export function wordsToText(words: readonly Word[]): string;
export function languages(): string[];
