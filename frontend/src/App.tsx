import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Code, ConnectError } from '@connectrpc/connect';
import { errorText, type PortalApi } from './api.ts';
import type {
  ArtifactDoc,
  DatasetDoc,
  DownloadDoc,
  EvaluationDoc,
  ModelDoc,
  PortalDoc,
  ProjectDoc,
  TrainingRefDoc,
  VariantDoc,
} from './types.ts';

type Path = (string | number)[];
type Update = (path: Path, value: unknown) => void;
type Tab = 'overview' | 'datasets' | 'models' | 'catalog';

interface Option {
  value: string | null;
  label: string;
}

const STATUSES: Option[] = [
  { value: 'draft', label: 'Черновик' },
  { value: 'ready', label: 'Готово' },
  { value: 'placeholder', label: 'Заглушка' },
];

const REPRESENTATIONS: Option[] = [
  { value: 'audio', label: 'Аудио' },
  { value: 'spectrogram', label: 'Спектрограмма' },
  { value: 'mel_spectrogram', label: 'Мел-спектрограмма' },
  { value: 'log_mel_spectrogram', label: 'Log-mel спектрограмма' },
];

const NUMERIC = new Set([
  'durationSeconds',
  'clipCount',
  'sampleRateHz',
  'channels',
  'parameterCount',
  'melBins',
  'frames',
  'clipDurationSeconds',
  'nFft',
  'hopLength',
  'train',
  'validation',
  'test',
]);

const INTEGER = new Set([
  'clipCount',
  'sampleRateHz',
  'channels',
  'parameterCount',
  'melBins',
  'frames',
  'nFft',
  'hopLength',
]);

const LABELS: Record<string, string> = {
  name: 'Название',
  code: 'Код',
  shortName: 'Короткое название',
  subtitle: 'Подзаголовок',
  description: 'Описание',
  classes: 'Классы — по одному на строке',
  classesStatus: 'Статус списка классов',
  status: 'Статус',
  license: 'Лицензия',
  durationSeconds: 'Длительность, секунд',
  clipCount: 'Количество фрагментов',
  sampleRateHz: 'Частота дискретизации, Гц',
  channels: 'Каналы',
  architecture: 'Архитектура',
  parameterCount: 'Количество параметров',
  representation: 'Представление данных',
  melBins: 'Мел-полосы',
  frames: 'Кадры',
  clipDurationSeconds: 'Длина фрагмента, секунд',
  nFft: 'Размер FFT',
  hopLength: 'Шаг окна, сэмплов',
  train: 'Train · доля',
  validation: 'Validation · доля',
  test: 'Test · доля',
  label: 'Подпись',
  format: 'Формат',
  url: 'Ссылка на файл',
  split: 'Выборка',
  datasetId: 'Датасет',
  variantId: 'Вариант',
};

function uid(prefix: string): string {
  const random = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(16).slice(2);
  return `${prefix}-${random.slice(0, 8)}`;
}

function projectTemplate(): ProjectDoc {
  return {
    id: uid('project'),
    code: '',
    name: 'Новый подпроект',
    shortName: '',
    subtitle: '',
    description: '',
    classes: [],
    classesStatus: 'draft',
    datasets: [],
    models: [],
  };
}

function portalTemplate(): PortalDoc {
  return {
    schemaVersion: 2,
    updatedAt: null,
    name: 'Новый каталог',
    description: '',
    projects: [],
  };
}

function datasetTemplate(): DatasetDoc {
  return {
    id: uid('dataset'),
    name: 'Новый датасет',
    status: 'draft',
    description: '',
    license: null,
    durationSeconds: null,
    clipCount: null,
    sampleRateHz: null,
    channels: null,
    split: null,
    downloads: [],
    variants: [],
  };
}

function variantTemplate(): VariantDoc {
  return {
    id: uid('variant'),
    name: 'Новый вариант',
    status: 'draft',
    representation: 'log_mel_spectrogram',
    preprocessing: null,
    clipCount: null,
    split: null,
    downloads: [],
  };
}

function modelTemplate(): ModelDoc {
  return {
    id: uid('model'),
    name: 'Новая модель',
    status: 'draft',
    description: '',
    architecture: null,
    parameterCount: null,
    input: null,
    trainingDatasets: [],
    evaluations: [],
    artifacts: [],
  };
}

function splitTemplate() {
  return { train: 0.7, validation: 0.15, test: 0.15 };
}

function preprocessingTemplate() {
  return {
    sampleRateHz: null,
    channels: null,
    clipDurationSeconds: null,
    nFft: null,
    hopLength: null,
    melBins: null,
  };
}

function inputTemplate() {
  return {
    representation: 'log_mel_spectrogram',
    melBins: null,
    frames: null,
    channels: null,
  };
}

function downloadTemplate(): DownloadDoc {
  return { label: '', format: 'zip', url: '' };
}

function artifactTemplate(): ArtifactDoc {
  return { format: 'onnx', url: '' };
}

function trainingTemplate(): TrainingRefDoc {
  return { datasetId: '', variantId: null };
}

function evaluationTemplate(): EvaluationDoc {
  return { datasetId: '', variantId: null, split: 'test', metrics: {} };
}

function getAt(root: unknown, path: Path): unknown {
  let value = root;
  for (const key of path) {
    if (value === null || value === undefined) return undefined;
    value = (value as Record<string | number, unknown>)[key];
  }
  return value;
}

function setAt<T>(root: T, path: Path, value: unknown): T {
  if (path.length === 0) return value as T;
  const [head, ...rest] = path;
  if (Array.isArray(root)) {
    const copy = root.slice();
    const index = Number(head);
    copy[index] = setAt(root[index], rest, value);
    return copy as T;
  }
  if (root && typeof root === 'object') {
    const current = root as Record<string, unknown>;
    const copy: Record<string, unknown> = { ...current };
    copy[String(head)] = setAt(current[String(head)], rest, value);
    return copy as T;
  }
  return root;
}

function removeAt<T>(root: T, path: Path): T {
  if (path.length === 0) return root;
  const parentPath = path.slice(0, -1);
  const parent = getAt(root, parentPath);
  if (!Array.isArray(parent)) return root;
  const index = Number(path[path.length - 1]);
  const copy = parent.slice();
  copy.splice(index, 1);
  return setAt(root, parentPath, copy);
}

function statusLabel(status: string | null): string {
  return STATUSES.find((item) => item.value === status)?.label ?? status ?? '';
}

function itemLabel(item: Record<string, unknown>): string {
  const name = item.name ?? item.label ?? item.format ?? item.datasetId ?? item.url;
  return typeof name === 'string' && name ? name : 'запись';
}

function FormField({
  label,
  value,
  onChange,
  options,
  multiline = false,
  lines = false,
  numeric = false,
  integer = false,
  wide = false,
}: {
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
  options?: Option[];
  multiline?: boolean;
  lines?: boolean;
  numeric?: boolean;
  integer?: boolean;
  wide?: boolean;
}) {
  let control: ReactNode;

  if (options) {
    const list = [...options];
    const current = value === null || value === undefined ? '' : String(value);
    if (value !== null && value !== undefined && !list.some((option) => String(option.value ?? '') === current)) {
      list.push({ value: current, label: current });
    }
    control = (
      <select
        value={current}
        onChange={(event) => {
          const selected = event.target.value;
          const option = list.find((item) => (item.value ?? '') === selected);
          onChange(option ? option.value : selected);
        }}
      >
        {list.map((option, index) => (
          <option key={`${String(option.value)}-${index}`} value={option.value ?? ''}>
            {option.label}
          </option>
        ))}
      </select>
    );
  } else if (lines) {
    control = (
      <textarea
        rows={5}
        value={((value as string[] | null | undefined) ?? []).join('\n')}
        onChange={(event) =>
          onChange(
            event.target.value
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean),
          )
        }
      />
    );
  } else if (multiline) {
    control = (
      <textarea
        rows={3}
        value={value === null || value === undefined ? '' : String(value)}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  } else {
    control = (
      <input
        type={numeric ? 'number' : 'text'}
        min={numeric ? 0 : undefined}
        step={numeric ? (integer ? 1 : 'any') : undefined}
        value={value === null || value === undefined ? '' : String(value)}
        placeholder={numeric || value === null || value === undefined ? 'Не указано' : ''}
        onChange={(event) => {
          const raw = event.target.value;
          if (!numeric) {
            onChange(raw);
            return;
          }
          onChange(raw === '' ? null : Number(raw));
        }}
      />
    );
  }

  return (
    <label className={`field ${wide ? 'wide' : ''}`}>
      <span>{label}</span>
      {control}
    </label>
  );
}

function Fields({
  object,
  keys,
  path,
  update,
}: {
  object: object;
  keys: string[];
  path: Path;
  update: Update;
}) {
  const values = object as Record<string, unknown>;
  return (
    <div className="fields">
      {keys.map((name) => {
        const value = values[name];
        const full = [...path, name];
        if (name === 'status' || name === 'classesStatus') {
          return (
            <FormField
              key={name}
              label={LABELS[name] ?? name}
              value={value}
              options={STATUSES}
              onChange={(next) => update(full, next)}
            />
          );
        }
        if (name === 'representation') {
          return (
            <FormField
              key={name}
              label={LABELS[name] ?? name}
              value={value}
              options={REPRESENTATIONS}
              onChange={(next) => update(full, next)}
            />
          );
        }
        if (name === 'description') {
          return (
            <FormField
              key={name}
              label={LABELS[name] ?? name}
              value={value}
              multiline
              wide
              onChange={(next) => update(full, next)}
            />
          );
        }
        if (name === 'classes') {
          return (
            <FormField
              key={name}
              label={LABELS[name] ?? name}
              value={value}
              lines
              wide
              onChange={(next) => update(full, next)}
            />
          );
        }
        return (
          <FormField
            key={name}
            label={LABELS[name] ?? name}
            value={value}
            numeric={NUMERIC.has(name)}
            integer={INTEGER.has(name)}
            onChange={(next) => update(full, next)}
          />
        );
      })}
    </div>
  );
}

function Identity({ id }: { id: string }) {
  return (
    <span className="identity" title="Стабильный идентификатор">
      {id}
    </span>
  );
}

function OptionalSection({
  object,
  field,
  path,
  title,
  keys,
  template,
  update,
  hint,
}: {
  object: object;
  field: string;
  path: Path;
  title: string;
  keys: string[];
  template: () => unknown;
  update: Update;
  hint?: string;
}) {
  const value = (object as Record<string, unknown>)[field];
  const full = [...path, field];

  if (value === null || value === undefined) {
    return (
      <section className="subsection">
        <div className="section-head">
          <h3>{title}</h3>
          <button type="button" className="quiet" onClick={() => update(full, template())}>
            + Указать
          </button>
        </div>
        <p className="hint">Не указано. Пустые значения сохраняются как null.</p>
      </section>
    );
  }

  return (
    <section className="subsection">
      <div className="section-head">
        <h3>{title}</h3>
        <button
          type="button"
          className="danger-text"
          onClick={() => {
            if (window.confirm('Убрать эти параметры?')) update(full, null);
          }}
        >
          Убрать
        </button>
      </div>
      <Fields object={value as object} keys={keys} path={full} update={update} />
      {hint && <p className="hint">{hint}</p>}
    </section>
  );
}

function Collection({
  items,
  path,
  title,
  hint,
  template,
  renderItem,
  update,
  remove,
}: {
  items: unknown[];
  path: Path;
  title: string;
  hint: string;
  template: () => unknown;
  renderItem: (item: unknown, path: Path) => ReactNode;
  update: Update;
  remove: (path: Path, item: Record<string, unknown>) => void;
}) {
  return (
    <section className="subsection">
      <div className="section-head">
        <h3>
          {title} <span className="count">{items.length}</span>
        </h3>
        <button type="button" className="quiet" onClick={() => update(path, [...items, template()])}>
          + Добавить
        </button>
      </div>
      {items.length === 0 ? (
        <p className="hint">{hint}</p>
      ) : (
        items.map((item, index) => (
          <div className="nested-item" key={(getAt(item, ['id']) as string) || index}>
            {renderItem(item, [...path, index])}
            <button
              type="button"
              className="danger-text remove-row"
              onClick={() => remove([...path, index], item as Record<string, unknown>)}
            >
              Удалить
            </button>
          </div>
        ))
      )}
    </section>
  );
}

function FileFields({
  item,
  path,
  update,
}: {
  item: DownloadDoc | ArtifactDoc;
  path: Path;
  update: Update;
}) {
  const keys = 'label' in item ? ['label', 'format', 'url'] : ['format', 'url'];
  return <Fields object={item} keys={keys} path={path} update={update} />;
}

function ReferenceForm({
  link,
  path,
  update,
  portal,
}: {
  link: TrainingRefDoc | EvaluationDoc;
  path: Path;
  update: Update;
  portal: PortalDoc;
}) {
  const datasets = portal.projects.flatMap((project) =>
    project.datasets.map((dataset) => ({
      id: dataset.id,
      label: `${project.shortName || project.name} / ${dataset.name}`,
      dataset,
    })),
  );
  const selected = datasets.find((item) => item.id === link.datasetId)?.dataset;
  const variants = selected?.variants ?? [];
  const missing = Boolean(link.datasetId) && !selected;

  return (
    <>
      <div className="fields">
        <FormField
          label="Датасет"
          value={link.datasetId}
          options={[{ value: '', label: 'Выберите датасет' }, ...datasets.map((item) => ({ value: item.id, label: item.label }))]}
          onChange={(next) => {
            update([...path, 'datasetId'], next ?? '');
            update([...path, 'variantId'], null);
          }}
        />
        <FormField
          label="Вариант"
          value={link.variantId}
          options={[
            { value: null, label: 'Исходный датасет' },
            ...variants.map((variant) => ({ value: variant.id, label: variant.name })),
          ]}
          onChange={(next) => update([...path, 'variantId'], next)}
        />
      </div>
      {missing && <p className="warning">Датасет удалён. Выберите другой или удалите эту ссылку.</p>}
    </>
  );
}

function MetricNameInput({
  name,
  onCommit,
}: {
  name: string;
  onCommit: (next: string) => boolean;
}) {
  const [draft, setDraft] = useState(name);

  useEffect(() => {
    setDraft(name);
  }, [name]);

  return (
    <input
      aria-label="Название метрики"
      value={draft}
      placeholder="Например, macroF1"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const next = draft.trim();
        if (next !== name && !onCommit(next)) setDraft(name);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function Metrics({
  metrics,
  path,
  update,
  onError,
}: {
  metrics: Record<string, number | null>;
  path: Path;
  update: Update;
  onError: (text: string) => void;
}) {
  const rename = (oldKey: string, nextKey: string): boolean => {
    if (!nextKey) {
      onError('Название метрики должно быть непустым и уникальным.');
      return false;
    }
    if (nextKey !== oldKey && Object.hasOwn(metrics, nextKey)) {
      onError('Название метрики должно быть непустым и уникальным.');
      return false;
    }
    const next: Record<string, number | null> = {};
    for (const [key, value] of Object.entries(metrics)) {
      next[key === oldKey ? nextKey : key] = value;
    }
    update(path, next);
    return true;
  };

  const add = () => {
    let name = 'accuracy';
    let index = 1;
    while (Object.hasOwn(metrics, name)) name = `metric${index++}`;
    update(path, { ...metrics, [name]: 0 });
  };

  const remove = (key: string) => {
    const next = { ...metrics };
    delete next[key];
    update(path, next);
  };

  return (
    <div className="metrics">
      <div className="metric-heading">
        <span>Метрика</span>
        <span>Значение</span>
      </div>
      {Object.entries(metrics).map(([key, value]) => (
        <div className="metric-row" key={key}>
          <MetricNameInput name={key} onCommit={(next) => rename(key, next)} />
          <input
            type="number"
            step="any"
            aria-label="Значение метрики"
            value={value === null ? '' : value}
            onChange={(event) =>
              update([...path, key], event.target.value === '' ? null : Number(event.target.value))
            }
          />
          <button
            type="button"
            className="danger-text"
            aria-label="Удалить метрику"
            onClick={() => remove(key)}
          >
            ×
          </button>
        </div>
      ))}
      <button type="button" className="quiet" onClick={add}>
        + Метрика
      </button>
      <p className="hint">
        Accuracy, precision, recall и F1 задаются долями: 0.85, не 85. Названия метрик можно менять.
      </p>
    </div>
  );
}

function VariantForm({
  variant,
  path,
  update,
  remove,
}: {
  variant: VariantDoc;
  path: Path;
  update: Update;
  remove: (path: Path, item: Record<string, unknown>) => void;
}) {
  return (
    <>
      <Identity id={variant.id} />
      <Fields
        object={variant}
        keys={['name', 'status', 'representation', 'clipCount']}
        path={path}
        update={update}
      />
      <OptionalSection
        object={variant}
        field="preprocessing"
        path={path}
        title="Параметры подготовки"
        keys={['sampleRateHz', 'channels', 'clipDurationSeconds', 'nFft', 'hopLength', 'melBins']}
        template={preprocessingTemplate}
        update={update}
      />
      <OptionalSection
        object={variant}
        field="split"
        path={path}
        title="Разбиение выборки"
        keys={['train', 'validation', 'test']}
        template={splitTemplate}
        update={update}
        hint="Доли от 0 до 1. Сумма должна быть равна 1."
      />
      <Collection
        items={variant.downloads}
        path={[...path, 'downloads']}
        title="Файлы варианта"
        hint="Пока ничего нет. Добавьте первую запись."
        template={downloadTemplate}
        renderItem={(item, itemPath) => (
          <FileFields item={item as DownloadDoc} path={itemPath} update={update} />
        )}
        update={update}
        remove={remove}
      />
    </>
  );
}

function DatasetForm({
  dataset,
  path,
  update,
  remove,
}: {
  dataset: DatasetDoc;
  path: Path;
  update: Update;
  remove: (path: Path, item: Record<string, unknown>) => void;
}) {
  return (
    <>
      <Fields
        object={dataset}
        keys={[
          'name',
          'status',
          'description',
          'license',
          'durationSeconds',
          'clipCount',
          'sampleRateHz',
          'channels',
        ]}
        path={path}
        update={update}
      />
      <OptionalSection
        object={dataset}
        field="split"
        path={path}
        title="Разбиение выборки"
        keys={['train', 'validation', 'test']}
        template={splitTemplate}
        update={update}
        hint="Доли от 0 до 1. Сумма должна быть равна 1."
      />
      <Collection
        items={dataset.downloads}
        path={[...path, 'downloads']}
        title="Файлы датасета"
        hint="Пока ничего нет. Добавьте первую запись."
        template={downloadTemplate}
        renderItem={(item, itemPath) => (
          <FileFields item={item as DownloadDoc} path={itemPath} update={update} />
        )}
        update={update}
        remove={remove}
      />
      <Collection
        items={dataset.variants}
        path={[...path, 'variants']}
        title="Производные варианты"
        hint="Пока ничего нет. Добавьте первый вариант."
        template={variantTemplate}
        renderItem={(item, itemPath) => (
          <VariantForm
            variant={item as VariantDoc}
            path={itemPath}
            update={update}
            remove={remove}
          />
        )}
        update={update}
        remove={remove}
      />
    </>
  );
}

function EvaluationForm({
  evaluation,
  path,
  update,
  portal,
  onError,
}: {
  evaluation: EvaluationDoc;
  path: Path;
  update: Update;
  portal: PortalDoc;
  onError: (text: string) => void;
}) {
  return (
    <>
      <ReferenceForm link={evaluation} path={path} update={update} portal={portal} />
      <div className="fields">
        <FormField
          label={LABELS.split}
          value={evaluation.split}
          options={[
            { value: 'test', label: 'Test' },
            { value: 'validation', label: 'Validation' },
            { value: 'train', label: 'Train' },
          ]}
          onChange={(next) => update([...path, 'split'], next ?? '')}
        />
      </div>
      <Metrics
        metrics={evaluation.metrics}
        path={[...path, 'metrics']}
        update={update}
        onError={onError}
      />
    </>
  );
}

function ModelForm({
  model,
  path,
  update,
  remove,
  portal,
  onError,
}: {
  model: ModelDoc;
  path: Path;
  update: Update;
  remove: (path: Path, item: Record<string, unknown>) => void;
  portal: PortalDoc;
  onError: (text: string) => void;
}) {
  return (
    <>
      <Fields
        object={model}
        keys={['name', 'status', 'description', 'architecture', 'parameterCount']}
        path={path}
        update={update}
      />
      <OptionalSection
        object={model}
        field="input"
        path={path}
        title="Вход модели"
        keys={['representation', 'melBins', 'frames', 'channels']}
        template={inputTemplate}
        update={update}
      />
      <Collection
        items={model.trainingDatasets}
        path={[...path, 'trainingDatasets']}
        title="Данные для обучения"
        hint="Пока ничего нет. Добавьте первую запись."
        template={trainingTemplate}
        renderItem={(item, itemPath) => (
          <ReferenceForm
            link={item as TrainingRefDoc}
            path={itemPath}
            update={update}
            portal={portal}
          />
        )}
        update={update}
        remove={remove}
      />
      <Collection
        items={model.evaluations}
        path={[...path, 'evaluations']}
        title="Оценки и метрики"
        hint="Пока ничего нет. Добавьте первую запись."
        template={evaluationTemplate}
        renderItem={(item, itemPath) => (
          <EvaluationForm
            evaluation={item as EvaluationDoc}
            path={itemPath}
            update={update}
            portal={portal}
            onError={onError}
          />
        )}
        update={update}
        remove={remove}
      />
      <Collection
        items={model.artifacts}
        path={[...path, 'artifacts']}
        title="Веса и файлы модели"
        hint="Пока ничего нет. Добавьте первую запись."
        template={artifactTemplate}
        renderItem={(item, itemPath) => (
          <FileFields item={item as ArtifactDoc} path={itemPath} update={update} />
        )}
        update={update}
        remove={remove}
      />
    </>
  );
}

function Card({
  item,
  path,
  type,
  update,
  remove,
  portal,
  onError,
}: {
  item: DatasetDoc | ModelDoc;
  path: Path;
  type: 'dataset' | 'model';
  update: Update;
  remove: (path: Path, item: Record<string, unknown>) => void;
  portal: PortalDoc;
  onError: (text: string) => void;
}) {
  const [open, setOpen] = useState(true);

  return (
    <details
      className="card"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <div>
          <span className="eyebrow">{type === 'dataset' ? 'ДАТАСЕТ' : 'МОДЕЛЬ'}</span>
          <h2>{item.name}</h2>
          <Identity id={item.id} />
        </div>
        <span className="badge">{statusLabel(item.status)}</span>
      </summary>
      <div className="card-body">
        {type === 'dataset' ? (
          <DatasetForm
            dataset={item as DatasetDoc}
            path={path}
            update={update}
            remove={remove}
          />
        ) : (
          <ModelForm
            model={item as ModelDoc}
            path={path}
            update={update}
            remove={remove}
            portal={portal}
            onError={onError}
          />
        )}
        <div className="card-bottom">
          <button
            type="button"
            className="danger-text"
            onClick={() => remove(path, item as unknown as Record<string, unknown>)}
          >
            Удалить {type === 'dataset' ? 'датасет' : 'модель'}
          </button>
        </div>
      </div>
    </details>
  );
}

function PreviewDialog({
  open,
  json,
  onClose,
}: {
  open: boolean;
  json: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-head">
        <h2>Текущий документ</h2>
        <button type="button" className="quiet" onClick={onClose}>
          Закрыть ×
        </button>
      </div>
      <pre>{json}</pre>
    </dialog>
  );
}

export default function App({ api }: { api: PortalApi }) {
  const [document, setDocument] = useState<PortalDoc | null>(null);
  const [etag, setEtag] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const saveRef = useRef<() => void>(() => {});
  const fieldsetRef = useRef<HTMLFieldSetElement>(null);

  const load = useMemo(
    () =>
      async (force = false): Promise<void> => {
        if (!force && dirtyRef.current) {
          if (!window.confirm('Отменить несохранённые изменения и прочитать файл заново?')) return;
        }
        setMessage(null);
        try {
          const result = await api.load();
          setDocument(result.portal);
          setEtag(result.etag);
          setDirty(false);
          setSelected((current) =>
            result.portal.projects.some((project) => project.id === current)
              ? current
              : result.portal.projects[0]?.id ?? null,
          );
        } catch (error) {
          if (error instanceof ConnectError && error.code === Code.NotFound) {
            setDocument(portalTemplate());
            setEtag('');
            setSelected(null);
            setDirty(true);
            setMessage({
              text: 'portal.json ещё нет в бакете. Заполните каталог и сохраните — файл будет создан.',
              error: false,
            });
            return;
          }
          setMessage({ text: `Не удалось загрузить каталог: ${errorText(error)}`, error: true });
        }
      },
    [api],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const update: Update = (path, value) => {
    setDocument((current) => (current ? setAt(current, path, value) : current));
    setDirty(true);
    setMessage(null);
  };

  const save = async () => {
    if (!document || saving || !dirty) return;

    const invalid = fieldsetRef.current?.querySelector<HTMLInputElement>('input:invalid');
    if (invalid) {
      invalid.reportValidity();
      return;
    }

    fieldsetRef.current?.querySelector<HTMLElement>(':focus')?.blur();
    setSaving(true);
    setMessage(null);
    try {
      const result = await api.save(document, etag);
      setDocument((current) => (current ? { ...current, updatedAt: result.updatedAt } : current));
      setEtag(result.etag);
      setDirty(false);
      setMessage({
        text: `Сохранено в S3. Дата обновления: ${result.updatedAt}.`,
        error: false,
      });
    } catch (error) {
      if (error instanceof ConnectError && error.code === Code.Aborted) {
        setMessage({
          text: `Конфликт версий: ${error.rawMessage || 'portal.json изменился.'} Нажмите «Обновить», чтобы загрузить актуальную версию.`,
          error: true,
        });
      } else {
        setMessage({ text: `Не сохранено: ${errorText(error)}`, error: true });
      }
    } finally {
      setSaving(false);
    }
  };

  saveRef.current = () => {
    void save();
  };

  const referencingModels = (ids: Set<string>, exceptProject?: string): string[] => {
    if (!document) return [];
    return document.projects
      .filter((project) => project.id !== exceptProject)
      .flatMap((project) => project.models)
      .filter((model) =>
        [...model.trainingDatasets, ...model.evaluations].some(
          (link) => ids.has(link.datasetId) || (link.variantId !== null && ids.has(link.variantId)),
        ),
      )
      .map((model) => model.name);
  };

  const removeItem = (path: Path, item: Record<string, unknown>) => {
    const parent = path[path.length - 2];
    let ids = new Set<string>();

    if (parent === 'datasets') {
      const variants = Array.isArray(item.variants) ? (item.variants as VariantDoc[]) : [];
      ids = new Set([String(item.id ?? ''), ...variants.map((variant) => variant.id)]);
    } else if (parent === 'variants') {
      ids = new Set([String(item.id ?? '')]);
    }

    const refs = referencingModels(ids);
    if (refs.length > 0) {
      setMessage({
        text: `Нельзя удалить: есть ссылки из моделей «${refs.join('», «')}». Сначала удалите или измените ссылки в данных обучения и оценках.`,
        error: true,
      });
      return;
    }
    if (!window.confirm(`Удалить «${itemLabel(item)}»? Файл изменится только после сохранения.`)) {
      return;
    }
    setDocument((current) => (current ? removeAt(current, path) : current));
    setDirty(true);
  };

  const removeProject = (index: number) => {
    if (!document) return;
    const project = document.projects[index];
    const ids = new Set(
      project.datasets.flatMap((item) => [
        item.id,
        ...item.variants.map((variant) => variant.id),
      ]),
    );
    const refs = referencingModels(ids, project.id);
    if (refs.length > 0) {
      setMessage({
        text: `Нельзя удалить: есть ссылки из моделей «${refs.join('», ')}». Сначала удалите или измените ссылки в данных обучения и оценках.`,
        error: true,
      });
      return;
    }
    if (
      !window.confirm(
        `Удалить «${project.name}» вместе со всеми моделями и датасетами? Файл изменится только после сохранения.`,
      )
    ) {
      return;
    }

    setDocument((current) =>
      current
        ? {
            ...current,
            projects: current.projects.filter((_, itemIndex) => itemIndex !== index),
          }
        : current,
    );
    setSelected((current) => {
      if (current !== project.id) return current;
      return document.projects.find((_, itemIndex) => itemIndex !== index)?.id ?? null;
    });
    setDirty(true);
  };

  const addProject = () => {
    if (!document) return;
    const project = projectTemplate();
    setDocument({ ...document, projects: [...document.projects, project] });
    setSelected(project.id);
    setTab('overview');
    setDirty(true);
  };

  const exportJson = () => {
    if (!document) return;
    const blob = new Blob([`${JSON.stringify(document, null, 2)}\n`], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement('a');
    anchor.href = url;
    anchor.download = 'portal.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const projectIndex = document ? document.projects.findIndex((item) => item.id === selected) : -1;
  const project = projectIndex >= 0 && document ? document.projects[projectIndex] : null;
  const projectPath: Path = ['projects', projectIndex];

  const modelCount = document?.projects.reduce((sum, item) => sum + item.models.length, 0) ?? 0;
  const datasetCount = document?.projects.reduce((sum, item) => sum + item.datasets.length, 0) ?? 0;
  const stateLabel = saving
    ? 'Сохраняем…'
    : dirty
      ? 'Есть изменения'
      : document
        ? 'Всё сохранено'
        : 'Загрузка…';

  return (
    <div className="portal-root">
      <fieldset className="portal-lock" disabled={saving} ref={fieldsetRef}>
        <aside className="sidebar">
          <a className="brand" href="/" aria-label="Домой" onClick={(event) => event.preventDefault()}>
            <span className="brand-icon">((·))</span>
            <span>
              ПОРТАЛ<span className="brand-small">СЛУХОВЫЕ ТЕХНОЛОГИИ</span>
            </span>
          </a>
          <div className="sidebar-heading">
            <span>ПОДПРОЕКТЫ</span>
            <span>{String(document?.projects.length ?? 0).padStart(2, '0')}</span>
          </div>
          <nav id="projects" aria-label="Подпроекты">
            {document?.projects.map((item, index) => (
              <button
                key={item.id}
                type="button"
                className={`project-link ${item.id === selected ? 'active' : ''}`}
                onClick={() => {
                  setSelected(item.id);
                  setTab('overview');
                }}
              >
                <span className="project-number">{String(index + 1).padStart(2, '0')}</span>
                <span>
                  {item.shortName || item.name}
                  <small>{item.code || item.id}</small>
                </span>
                <span className="project-arrow">↗</span>
              </button>
            ))}
          </nav>
          <button type="button" className="add-project" onClick={addProject}>
            + Новый подпроект
          </button>
          <div className="sidebar-bottom">
            <span className="live-dot" /> локальный редактор
            <span>portal.json · schema v2</span>
          </div>
        </aside>

        <div className="workspace">
          <header className="topbar">
            <span>
              РЕДАКТОР КАТАЛОГА <span className="muted">/ S3</span>
            </span>
            <div className="top-actions">
              <span id="save-state" role="status" className={dirty && !saving ? 'unsaved' : ''}>
                {stateLabel}
              </span>
              <button type="button" className="quiet" onClick={() => void load()}>
                Обновить
              </button>
              <button type="button" className="quiet" onClick={exportJson}>
                Скачать JSON
              </button>
              <button
                type="button"
                className="primary"
                id="save-button"
                disabled={!document || saving || !dirty}
                onClick={() => void save()}
              >
                Сохранить
              </button>
            </div>
          </header>

          {message && (
            <div id="message" role="alert" className={message.error ? '' : 'success'}>
              {message.text}
            </div>
          )}

          <main id="main">
            {!document ? (
              <div className="empty">Загрузка каталога…</div>
            ) : (
              <>
                <div className="page-heading">
                  <div>
                    <div className="eyebrow">
                      ПАНЕЛЬ УПРАВЛЕНИЯ / {project ? project.code || 'ПОДПРОЕКТ' : 'КАТАЛОГ'}
                    </div>
                    <h1>{project ? project.name : 'Каталог проектов'}</h1>
                    <p>
                      {project
                        ? 'Описание, данные и нейросетевые модели — в одном месте.'
                        : 'Добавьте первый подпроект, чтобы начать работу.'}
                    </p>
                  </div>
                  <button type="button" className="quiet" onClick={() => setPreviewOpen(true)}>
                    Посмотреть JSON ↗
                  </button>
                </div>

                <div className="stats">
                  <div>
                    <strong>{String(document.projects.length).padStart(2, '0')}</strong>
                    <span>подпроекта</span>
                  </div>
                  <div>
                    <strong>{String(modelCount).padStart(2, '0')}</strong>
                    <span>моделей</span>
                  </div>
                  <div>
                    <strong>{String(datasetCount).padStart(2, '0')}</strong>
                    <span>датасетов</span>
                  </div>
                  <div className="signal" aria-hidden="true">
                    {[12, 25, 17, 37, 52, 28, 62, 44, 24, 48, 34, 17, 30, 12].map((height, index) => (
                      <i key={index} className={`bar b${height}`} />
                    ))}
                  </div>
                </div>

                <div className="tabs" role="tablist" aria-label="Разделы редактора">
                  {(
                    [
                      ['overview', 'Обзор'],
                      ['datasets', `Датасеты${project ? ` · ${project.datasets.length}` : ''}`],
                      ['models', `Модели${project ? ` · ${project.models.length}` : ''}`],
                      ['catalog', 'Настройки каталога'],
                    ] as Array<[Tab, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={tab === id}
                      className={tab === id ? 'active' : ''}
                      onClick={() => setTab(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {tab === 'catalog' && (
                  <section className="card flat">
                    <div className="section-head">
                      <h2>Общий проект</h2>
                      <span className="badge">schema v{document.schemaVersion}</span>
                    </div>
                    <Fields object={document} keys={['name', 'description']} path={[]} update={update} />
                    <p className="hint">
                      Последнее сохранение: {document.updatedAt || 'ещё не указано'}. Дата обновляется
                      автоматически при записи файла.
                    </p>
                  </section>
                )}

                {tab !== 'catalog' && !project && (
                  <div className="empty">
                    <h2>Здесь начинается новый проект</h2>
                    <p>Создайте подпроект кнопкой слева.</p>
                    <button type="button" className="primary" onClick={addProject}>
                      + Создать подпроект
                    </button>
                  </div>
                )}

                {tab === 'overview' && project && (
                  <section className="card flat">
                    <div className="section-head">
                      <h2>Паспорт подпроекта</h2>
                      <Identity id={project.id} />
                    </div>
                    <Fields
                      object={project}
                      keys={[
                        'name',
                        'code',
                        'shortName',
                        'subtitle',
                        'description',
                        'classesStatus',
                        'classes',
                      ]}
                      path={projectPath}
                      update={update}
                    />
                    <div className="card-bottom">
                      <p className="hint">ID создаётся автоматически и не меняется при переименовании.</p>
                      <button
                        type="button"
                        className="danger-text"
                        onClick={() => removeProject(projectIndex)}
                      >
                        Удалить подпроект
                      </button>
                    </div>
                  </section>
                )}

                {(tab === 'datasets' || tab === 'models') && project && (
                  <>
                    <div className="section-head list-heading">
                      <div>
                        <h2>{tab === 'datasets' ? 'Данные и их варианты' : 'Нейросетевые модели'}</h2>
                        <p className="hint">
                          {tab === 'datasets'
                            ? 'Исходные записи, подготовленные наборы и параметры обработки.'
                            : 'Архитектуры, обучающие выборки, метрики и файлы весов.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="primary"
                        onClick={() =>
                          update(
                            [...projectPath, tab],
                            tab === 'datasets'
                              ? [...project.datasets, datasetTemplate()]
                              : [...project.models, modelTemplate()],
                          )
                        }
                      >
                        + {tab === 'datasets' ? 'Датасет' : 'Модель'}
                      </button>
                    </div>

                    {tab === 'datasets' &&
                      (project.datasets.length === 0 ? (
                        <div className="empty">Здесь пока ничего нет. Добавьте первую запись.</div>
                      ) : (
                        project.datasets.map((item, index) => (
                          <Card
                            key={item.id}
                            item={item}
                            path={[...projectPath, 'datasets', index]}
                            type="dataset"
                            update={update}
                            remove={removeItem}
                            portal={document}
                            onError={(text) => setMessage({ text, error: true })}
                          />
                        ))
                      ))}

                    {tab === 'models' &&
                      (project.models.length === 0 ? (
                        <div className="empty">Здесь пока ничего нет. Добавьте первую запись.</div>
                      ) : (
                        project.models.map((item, index) => (
                          <Card
                            key={item.id}
                            item={item}
                            path={[...projectPath, 'models', index]}
                            type="model"
                            update={update}
                            remove={removeItem}
                            portal={document}
                            onError={(text) => setMessage({ text, error: true })}
                          />
                        ))
                      ))}
                  </>
                )}
              </>
            )}
          </main>

          <footer>
            Изменения сохраняются только по кнопке или Ctrl / ⌘ + S. <span>Ctrl / ⌘ + S</span>
          </footer>
        </div>
      </fieldset>

      <PreviewDialog
        open={previewOpen}
        json={document ? JSON.stringify(document, null, 2) : ''}
        onClose={() => setPreviewOpen(false)}
      />
    </div>
  );
}
