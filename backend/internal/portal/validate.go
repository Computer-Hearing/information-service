package portal

import (
	"fmt"
	"math"
	"net/url"
	"strings"

	portalv1 "information-service/gen/portal/v1"
)

// ValidationError — ошибка бизнес-валидации каталога.
// В Connect превращается в CodeInvalidArgument.
type ValidationError struct {
	Message string
}

func (e *ValidationError) Error() string { return e.Message }

func invalid(format string, args ...any) error {
	return &ValidationError{Message: fmt.Sprintf(format, args...)}
}

// Validate проверяет каталог schemaVersion 2 по тем же правилам, что и
// прежний локальный редактор: уникальность ID, числа, разбиения, ссылки
// между моделями и данными, метрики.
func Validate(p *portalv1.Portal) error {
	if p == nil {
		return invalid("Каталог: пустой документ")
	}
	if p.GetSchemaVersion() != 2 {
		return invalid("Поддерживается schemaVersion: 2")
	}
	if strings.TrimSpace(p.GetName()) == "" {
		return invalid("Заполните название каталога")
	}

	projectIDs := make(map[string]struct{})
	datasetIDs := make(map[string]struct{})
	variantIDs := make(map[string]struct{})
	modelIDs := make(map[string]struct{})

	datasetByID := make(map[string]*portalv1.Dataset)
	variantDataset := make(map[string]string)

	for _, project := range p.GetProjects() {
		if err := validateNamed(project.GetId(), project.GetName(), "Подпроект"); err != nil {
			return err
		}
		if err := ensureUnique(projectIDs, project.GetId()); err != nil {
			return err
		}
		for _, class := range project.GetClasses() {
			if strings.TrimSpace(class) == "" {
				return invalid("Классы должны быть непустыми строками")
			}
		}

		for _, dataset := range project.GetDatasets() {
			if err := validateNamed(dataset.GetId(), dataset.GetName(), "Датасет"); err != nil {
				return err
			}
			if err := ensureUnique(datasetIDs, dataset.GetId()); err != nil {
				return err
			}
			datasetByID[dataset.GetId()] = dataset

			if err := validateDataset(dataset); err != nil {
				return err
			}

			for _, variant := range dataset.GetVariants() {
				if err := validateNamed(variant.GetId(), variant.GetName(), "Вариант"); err != nil {
					return err
				}
				if err := ensureUnique(variantIDs, variant.GetId()); err != nil {
					return err
				}
				variantDataset[variant.GetId()] = dataset.GetId()
				if err := validateVariant(variant); err != nil {
					return err
				}
			}
		}

		for _, model := range project.GetModels() {
			if err := validateNamed(model.GetId(), model.GetName(), "Модель"); err != nil {
				return err
			}
			if err := ensureUnique(modelIDs, model.GetId()); err != nil {
				return err
			}
			if err := validateModel(model); err != nil {
				return err
			}
		}
	}

	// Ссылки проверяются после сбора всех датасетов: модель может ссылаться
	// на датасет из другого подпроекта.
	for _, project := range p.GetProjects() {
		for _, model := range project.GetModels() {
			for _, ref := range model.GetTrainingDatasets() {
				if err := validateReference(model.GetName(), ref.GetDatasetId(), ref.GetVariantId(), datasetByID, variantDataset); err != nil {
					return err
				}
			}
			for _, evaluation := range model.GetEvaluations() {
				if err := validateReference(model.GetName(), evaluation.GetDatasetId(), evaluation.GetVariantId(), datasetByID, variantDataset); err != nil {
					return err
				}
				switch evaluation.GetSplit() {
				case "train", "validation", "test":
				default:
					return invalid("Выберите выборку для оценки")
				}
				if err := validateMetrics(evaluation.GetMetrics()); err != nil {
					return err
				}
			}
			for _, artifact := range model.GetArtifacts() {
				if err := validateURL(artifact.GetUrl(), "Ссылка на артефакт"); err != nil {
					return err
				}
			}
		}
	}

	return nil
}

func validateNamed(id, name, kind string) error {
	if strings.TrimSpace(id) == "" {
		return invalid("%s: заполните id", kind)
	}
	if strings.TrimSpace(name) == "" {
		return invalid("%s: заполните name", kind)
	}
	return nil
}

func ensureUnique(seen map[string]struct{}, id string) error {
	if _, exists := seen[id]; exists {
		return invalid("Повторяющийся ID: %s", id)
	}
	seen[id] = struct{}{}
	return nil
}

func validateDataset(dataset *portalv1.Dataset) error {
	label := dataset.GetName()

	if err := checkNonNegativeFloat(dataset.GetDurationSeconds(), dataset.DurationSeconds != nil, label, "durationSeconds"); err != nil {
		return err
	}
	if err := checkNonNegativeInt(dataset.GetClipCount(), dataset.ClipCount != nil, label, "clipCount"); err != nil {
		return err
	}
	if err := checkNonNegativeInt(dataset.GetSampleRateHz(), dataset.SampleRateHz != nil, label, "sampleRateHz"); err != nil {
		return err
	}
	if err := checkNonNegativeInt(dataset.GetChannels(), dataset.Channels != nil, label, "channels"); err != nil {
		return err
	}
	if err := validateSplit(dataset.GetSplit(), label); err != nil {
		return err
	}
	for _, download := range dataset.GetDownloads() {
		if err := validateURL(download.GetUrl(), "downloads"); err != nil {
			return err
		}
	}
	return nil
}

func validateVariant(variant *portalv1.Variant) error {
	label := variant.GetName()

	if err := checkNonNegativeInt(variant.GetClipCount(), variant.ClipCount != nil, label, "clipCount"); err != nil {
		return err
	}
	if err := validateSplit(variant.GetSplit(), label); err != nil {
		return err
	}
	for _, download := range variant.GetDownloads() {
		if err := validateURL(download.GetUrl(), "downloads"); err != nil {
			return err
		}
	}
	if preprocessing := variant.GetPreprocessing(); preprocessing != nil {
		if err := checkNonNegativeInt(preprocessing.GetSampleRateHz(), preprocessing.SampleRateHz != nil, label, "sampleRateHz"); err != nil {
			return err
		}
		if err := checkNonNegativeInt(preprocessing.GetChannels(), preprocessing.Channels != nil, label, "channels"); err != nil {
			return err
		}
		if err := checkNonNegativeFloat(preprocessing.GetClipDurationSeconds(), preprocessing.ClipDurationSeconds != nil, label, "clipDurationSeconds"); err != nil {
			return err
		}
		if err := checkNonNegativeInt(preprocessing.GetNFft(), preprocessing.NFft != nil, label, "nFft"); err != nil {
			return err
		}
		if err := checkNonNegativeInt(preprocessing.GetHopLength(), preprocessing.HopLength != nil, label, "hopLength"); err != nil {
			return err
		}
		if err := checkNonNegativeInt(preprocessing.GetMelBins(), preprocessing.MelBins != nil, label, "melBins"); err != nil {
			return err
		}
	}
	return nil
}

func validateModel(model *portalv1.Model) error {
	label := model.GetName()

	if err := checkNonNegativeInt(model.GetParameterCount(), model.ParameterCount != nil, label, "parameterCount"); err != nil {
		return err
	}
	if input := model.GetInput(); input != nil {
		if err := checkNonNegativeInt(input.GetMelBins(), input.MelBins != nil, label, "input.melBins"); err != nil {
			return err
		}
		if err := checkNonNegativeInt(input.GetFrames(), input.Frames != nil, label, "input.frames"); err != nil {
			return err
		}
		if err := checkNonNegativeInt(input.GetChannels(), input.Channels != nil, label, "input.channels"); err != nil {
			return err
		}
	}
	return nil
}

func validateSplit(split *portalv1.Split, label string) error {
	if split == nil {
		return nil
	}
	parts := map[string]float64{
		"train":      split.GetTrain(),
		"validation": split.GetValidation(),
		"test":       split.GetTest(),
	}
	sum := 0.0
	for name, value := range parts {
		if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value > 1 {
			return invalid("%s: %s должно быть долей от 0 до 1", label, name)
		}
		sum += value
	}
	if math.Abs(sum-1) > 1e-6 {
		return invalid("%s: сумма долей должна быть равна 1", label)
	}
	return nil
}

func validateReference(modelName, datasetID, variantID string, datasets map[string]*portalv1.Dataset, variants map[string]string) error {
	if _, ok := datasets[datasetID]; !ok {
		return invalid("%s: выберите существующий датасет", modelName)
	}
	if variantID == "" {
		return nil
	}
	owner, ok := variants[variantID]
	if !ok || owner != datasetID {
		return invalid("%s: вариант не принадлежит выбранному датасету", modelName)
	}
	return nil
}

func validateMetrics(metrics map[string]float64) error {
	if len(metrics) == 0 {
		return invalid("Добавьте хотя бы одну метрику")
	}
	bounded := map[string]bool{
		"accuracy":  true,
		"macroF1":   true,
		"microF1":   true,
		"precision": true,
		"recall":    true,
		"f1":        true,
		"rocAuc":    true,
	}
	for name, value := range metrics {
		if strings.TrimSpace(name) == "" {
			return invalid("Название метрики не может быть пустым")
		}
		if math.IsNaN(value) || math.IsInf(value, 0) {
			return invalid("Метрика %s: требуется конечное число", name)
		}
		if bounded[name] && (value < 0 || value > 1) {
			return invalid("Метрика %s: допустимы значения от 0 до 1", name)
		}
	}
	return nil
}

func validateURL(raw, label string) error {
	if strings.TrimSpace(raw) == "" {
		return invalid("%s: заполните URL", label)
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return invalid("%s: некорректный URL", label)
	}
	if parsed.Scheme != "" && parsed.Scheme != "http" && parsed.Scheme != "https" {
		return invalid("%s: допустимы HTTP(S) или относительные ссылки", label)
	}
	return nil
}

func checkNonNegativeInt(value int32, present bool, label, field string) error {
	if !present {
		return nil
	}
	if value < 0 {
		return invalid("%s: %s должно быть неотрицательным целым", label, field)
	}
	return nil
}

func checkNonNegativeFloat(value float64, present bool, label, field string) error {
	if !present {
		return nil
	}
	if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 {
		return invalid("%s: %s должно быть неотрицательным числом", label, field)
	}
	return nil
}
