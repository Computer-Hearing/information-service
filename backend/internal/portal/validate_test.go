package portal_test

import (
	"math"
	"os"
	"strings"
	"testing"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"

	portalv1 "information-service/gen/portal/v1"
	"information-service/internal/portal"
)

func loadExample(t *testing.T) *portalv1.Portal {
	t.Helper()
	raw, err := os.ReadFile("../../../examples/portal.json")
	if err != nil {
		t.Fatalf("read example: %v", err)
	}
	var doc portalv1.Portal
	if err := protojson.Unmarshal(raw, &doc); err != nil {
		t.Fatalf("unmarshal example: %v", err)
	}
	return &doc
}

func clone(t *testing.T, doc *portalv1.Portal) *portalv1.Portal {
	t.Helper()
	cloned, ok := proto.Clone(doc).(*portalv1.Portal)
	if !ok {
		t.Fatal("clone: unexpected type")
	}
	return cloned
}

func linkedData(t *testing.T, doc *portalv1.Portal) *portalv1.Portal {
	t.Helper()
	doc = clone(t, doc)
	dataset := doc.Projects[0].Datasets[0]
	if len(dataset.Variants) == 0 {
		t.Fatal("example has no variants")
	}
	variantID := dataset.Variants[0].Id
	model := doc.Projects[0].Models[0]
	model.TrainingDatasets = []*portalv1.TrainingDatasetRef{
		{DatasetId: dataset.Id, VariantId: proto.String(variantID)},
	}
	model.Evaluations = []*portalv1.Evaluation{
		{
			DatasetId: dataset.Id,
			VariantId: proto.String(variantID),
			Split:     "test",
			Metrics:   map[string]float64{"accuracy": 0.9, "latencyMs": 25},
		},
	}
	return doc
}

func TestExampleIsValid(t *testing.T) {
	if err := portal.Validate(loadExample(t)); err != nil {
		t.Fatalf("example must be valid: %v", err)
	}
}

func TestLinkedDataIsValid(t *testing.T) {
	doc := linkedData(t, loadExample(t))
	if err := portal.Validate(doc); err != nil {
		t.Fatalf("linked data must be valid: %v", err)
	}
}

func TestEmptyProjectsAllowed(t *testing.T) {
	doc := clone(t, loadExample(t))
	doc.Projects = nil
	if err := portal.Validate(doc); err != nil {
		t.Fatalf("empty catalog must be valid: %v", err)
	}
}

func TestDuplicateProjectIDRejected(t *testing.T) {
	doc := clone(t, loadExample(t))
	doc.Projects = append(doc.Projects, clone(t, loadExample(t)).Projects[0])
	assertInvalid(t, doc, "Повторяющийся ID")
}

func TestDuplicateDatasetIDRejected(t *testing.T) {
	doc := clone(t, loadExample(t))
	doc.Projects[0].Datasets = append(doc.Projects[0].Datasets, doc.Projects[0].Datasets[0])
	assertInvalid(t, doc, "Повторяющийся ID")
}

func TestDeletedDatasetReferenceRejected(t *testing.T) {
	doc := linkedData(t, loadExample(t))
	doc.Projects[0].Datasets = nil
	assertInvalid(t, doc, "выберите существующий датасет")
}

func TestWrongVariantParentRejected(t *testing.T) {
	doc := linkedData(t, loadExample(t))
	doc.Projects[0].Models[0].TrainingDatasets[0].DatasetId = doc.Projects[1].Datasets[0].Id
	assertInvalid(t, doc, "вариант не принадлежит выбранному датасету")
}

func TestBadNumbersAndSplitsRejected(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(doc *portalv1.Portal)
	}{
		{"negative clipCount", func(doc *portalv1.Portal) {
			doc.Projects[0].Datasets[0].ClipCount = proto.Int32(-1)
		}},
		{"negative channels", func(doc *portalv1.Portal) {
			doc.Projects[0].Datasets[0].Channels = proto.Int32(-1)
		}},
		{"nan duration", func(doc *portalv1.Portal) {
			doc.Projects[0].Datasets[0].DurationSeconds = proto.Float64(math.NaN())
		}},
		{"split sum", func(doc *portalv1.Portal) {
			doc.Projects[0].Datasets[0].Split = &portalv1.Split{Train: 0.8, Validation: 0.2, Test: 0.2}
		}},
		{"split range", func(doc *portalv1.Portal) {
			doc.Projects[0].Datasets[0].Split = &portalv1.Split{Train: -0.1, Validation: 0.55, Test: 0.55}
		}},
		{"negative parameterCount", func(doc *portalv1.Portal) {
			doc.Projects[0].Models[0].ParameterCount = proto.Int32(-1)
		}},
		{"bad download url", func(doc *portalv1.Portal) {
			doc.Projects[0].Datasets[0].Downloads[0].Url = "ftp://example.com/file.zip"
		}},
		{"empty download url", func(doc *portalv1.Portal) {
			doc.Projects[0].Datasets[0].Downloads[0].Url = "  "
		}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			doc := clone(t, loadExample(t))
			tc.mutate(doc)
			if err := portal.Validate(doc); err == nil {
				t.Fatal("expected validation error")
			}
		})
	}
}

func TestBadMetricsRejected(t *testing.T) {
	cases := []map[string]float64{
		{},
		{"accuracy": 85},
		{"loss": math.Inf(1)},
		{"accuracy": math.NaN()},
		{" ": 1},
	}
	for _, metrics := range cases {
		doc := linkedData(t, loadExample(t))
		doc.Projects[0].Models[0].Evaluations[0].Metrics = metrics
		if err := portal.Validate(doc); err == nil {
			t.Fatalf("metrics %v must be rejected", metrics)
		}
	}
}

func TestBadEvaluationSplitRejected(t *testing.T) {
	doc := linkedData(t, loadExample(t))
	doc.Projects[0].Models[0].Evaluations[0].Split = "holdout"
	assertInvalid(t, doc, "Выберите выборку")
}

func TestSchemaVersionAndNameRejected(t *testing.T) {
	doc := clone(t, loadExample(t))
	doc.SchemaVersion = 1
	assertInvalid(t, doc, "schemaVersion")

	doc = clone(t, loadExample(t))
	doc.Name = "   "
	assertInvalid(t, doc, "название каталога")
}

func TestEmptyNameRejected(t *testing.T) {
	doc := clone(t, loadExample(t))
	doc.Projects[0].Name = ""
	assertInvalid(t, doc, "заполните name")
}

func TestBlankClassRejected(t *testing.T) {
	doc := clone(t, loadExample(t))
	doc.Projects[0].Classes = append(doc.Projects[0].Classes, "  ")
	assertInvalid(t, doc, "Классы")
}

func assertInvalid(t *testing.T, doc *portalv1.Portal, contains string) {
	t.Helper()
	err := portal.Validate(doc)
	if err == nil {
		t.Fatalf("expected validation error containing %q", contains)
	}
	if !strings.Contains(err.Error(), contains) {
		t.Fatalf("error %q does not contain %q", err.Error(), contains)
	}
}
