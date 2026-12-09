// Типы редактируемого документа. Это ровно portal.json schemaVersion 2:
// поля, которых нет в JSON, представлены как null, чтобы редактор мог
// показать «Не указано» и вернуть их обратно как null.
import type { JsonValue } from '@bufbuild/protobuf';

export interface SplitDoc {
  train: number;
  validation: number;
  test: number;
}

export interface PreprocessingDoc {
  sampleRateHz: number | null;
  channels: number | null;
  clipDurationSeconds: number | null;
  nFft: number | null;
  hopLength: number | null;
  melBins: number | null;
}

export interface DownloadDoc {
  label: string | null;
  format: string | null;
  url: string;
}

export interface VariantDoc {
  id: string;
  name: string;
  status: string | null;
  representation: string | null;
  preprocessing: PreprocessingDoc | null;
  clipCount: number | null;
  split: SplitDoc | null;
  downloads: DownloadDoc[];
}

export interface DatasetDoc {
  id: string;
  name: string;
  status: string | null;
  description: string | null;
  license: string | null;
  durationSeconds: number | null;
  clipCount: number | null;
  sampleRateHz: number | null;
  channels: number | null;
  split: SplitDoc | null;
  downloads: DownloadDoc[];
  variants: VariantDoc[];
}

export interface ModelInputDoc {
  representation: string | null;
  melBins: number | null;
  frames: number | null;
  channels: number | null;
}

export interface TrainingRefDoc {
  datasetId: string;
  variantId: string | null;
}

export interface EvaluationDoc {
  datasetId: string;
  variantId: string | null;
  split: string;
  metrics: Record<string, number | null>;
}

export interface ArtifactDoc {
  format: string | null;
  url: string;
}

export interface ModelDoc {
  id: string;
  name: string;
  status: string | null;
  description: string | null;
  architecture: string | null;
  parameterCount: number | null;
  input: ModelInputDoc | null;
  trainingDatasets: TrainingRefDoc[];
  evaluations: EvaluationDoc[];
  artifacts: ArtifactDoc[];
}

export interface ProjectDoc {
  id: string;
  code: string | null;
  name: string;
  shortName: string | null;
  subtitle: string | null;
  description: string | null;
  classes: string[];
  classesStatus: string | null;
  datasets: DatasetDoc[];
  models: ModelDoc[];
}

export interface PortalDoc {
  schemaVersion: number;
  updatedAt: string | null;
  name: string;
  description: string | null;
  projects: ProjectDoc[];
}

type Raw = Record<string, unknown>;

function record(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function split(raw: unknown): SplitDoc | null {
  if (raw === null || raw === undefined) return null;
  const value = record(raw);
  return {
    train: number(value.train),
    validation: number(value.validation),
    test: number(value.test),
  };
}

function preprocessing(raw: unknown): PreprocessingDoc | null {
  if (raw === null || raw === undefined) return null;
  const value = record(raw);
  return {
    sampleRateHz: optionalNumber(value.sampleRateHz),
    channels: optionalNumber(value.channels),
    clipDurationSeconds: optionalNumber(value.clipDurationSeconds),
    nFft: optionalNumber(value.nFft),
    hopLength: optionalNumber(value.hopLength),
    melBins: optionalNumber(value.melBins),
  };
}

function download(raw: unknown): DownloadDoc {
  const value = record(raw);
  return {
    label: optionalText(value.label),
    format: optionalText(value.format),
    url: text(value.url),
  };
}

function variant(raw: unknown): VariantDoc {
  const value = record(raw);
  return {
    id: text(value.id),
    name: text(value.name),
    status: optionalText(value.status),
    representation: optionalText(value.representation),
    preprocessing: preprocessing(value.preprocessing),
    clipCount: optionalNumber(value.clipCount),
    split: split(value.split),
    downloads: array(value.downloads).map(download),
  };
}

function dataset(raw: unknown): DatasetDoc {
  const value = record(raw);
  return {
    id: text(value.id),
    name: text(value.name),
    status: optionalText(value.status),
    description: optionalText(value.description),
    license: optionalText(value.license),
    durationSeconds: optionalNumber(value.durationSeconds),
    clipCount: optionalNumber(value.clipCount),
    sampleRateHz: optionalNumber(value.sampleRateHz),
    channels: optionalNumber(value.channels),
    split: split(value.split),
    downloads: array(value.downloads).map(download),
    variants: array(value.variants).map(variant),
  };
}

function modelInput(raw: unknown): ModelInputDoc | null {
  if (raw === null || raw === undefined) return null;
  const value = record(raw);
  return {
    representation: optionalText(value.representation),
    melBins: optionalNumber(value.melBins),
    frames: optionalNumber(value.frames),
    channels: optionalNumber(value.channels),
  };
}

function trainingRef(raw: unknown): TrainingRefDoc {
  const value = record(raw);
  return {
    datasetId: text(value.datasetId),
    variantId: optionalText(value.variantId),
  };
}

function evaluation(raw: unknown): EvaluationDoc {
  const value = record(raw);
  const metrics: Record<string, number | null> = {};
  for (const [key, metric] of Object.entries(record(value.metrics))) {
    metrics[key] = optionalNumber(metric);
  }
  return {
    datasetId: text(value.datasetId),
    variantId: optionalText(value.variantId),
    split: text(value.split),
    metrics,
  };
}

function artifact(raw: unknown): ArtifactDoc {
  const value = record(raw);
  return {
    format: optionalText(value.format),
    url: text(value.url),
  };
}

function model(raw: unknown): ModelDoc {
  const value = record(raw);
  return {
    id: text(value.id),
    name: text(value.name),
    status: optionalText(value.status),
    description: optionalText(value.description),
    architecture: optionalText(value.architecture),
    parameterCount: optionalNumber(value.parameterCount),
    input: modelInput(value.input),
    trainingDatasets: array(value.trainingDatasets).map(trainingRef),
    evaluations: array(value.evaluations).map(evaluation),
    artifacts: array(value.artifacts).map(artifact),
  };
}

function project(raw: unknown): ProjectDoc {
  const value = record(raw);
  return {
    id: text(value.id),
    code: optionalText(value.code),
    name: text(value.name),
    shortName: optionalText(value.shortName),
    subtitle: optionalText(value.subtitle),
    description: optionalText(value.description),
    classes: array(value.classes).filter((item): item is string => typeof item === 'string'),
    classesStatus: optionalText(value.classesStatus),
    datasets: array(value.datasets).map(dataset),
    models: array(value.models).map(model),
  };
}

export function portalFromJson(raw: unknown): PortalDoc {
  const value = record(raw);
  return {
    schemaVersion: number(value.schemaVersion),
    updatedAt: optionalText(value.updatedAt),
    name: text(value.name),
    description: optionalText(value.description),
    projects: array(value.projects).map(project),
  };
}

function dropNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropNulls);
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Raw)) {
      if (item === null || item === undefined) continue;
      result[key] = dropNulls(item);
    }
    return result;
  }
  return value;
}

// JSON для SavePortal: null-поля не отправляем — в protobuf это unset.
export function portalToJson(document: PortalDoc): JsonValue {
  return dropNulls(document) as JsonValue;
}
