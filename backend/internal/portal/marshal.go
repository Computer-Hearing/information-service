package portal

import (
	"bytes"
	"encoding/json"
	"fmt"

	"google.golang.org/protobuf/reflect/protoreflect"

	portalv1 "information-service/gen/portal/v1"
)

// Marshal сериализует каталог в JSON-представление, которое читает основной
// фронт. protojson с EmitUnpopulated не отдаёт null для unset optional-полей,
// поэтому поля обходим через protoreflect: unset-поля с presence (optional и
// сообщения) превращаются в null, пустые repeated — в [], пустые map — в {}.
// Порядок ключей — алфавитный (encoding/json сортирует map), для потребителя
// это не имеет значения.
func Marshal(p *portalv1.Portal) ([]byte, error) {
	value, err := messageValue(p.ProtoReflect())
	if err != nil {
		return nil, err
	}

	var buf bytes.Buffer
	encoder := json.NewEncoder(&buf)
	encoder.SetEscapeHTML(false)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(value); err != nil {
		return nil, fmt.Errorf("encode portal: %w", err)
	}
	return buf.Bytes(), nil
}

func messageValue(message protoreflect.Message) (map[string]any, error) {
	fields := message.Descriptor().Fields()
	result := make(map[string]any, fields.Len())

	for i := 0; i < fields.Len(); i++ {
		field := fields.Get(i)
		name := field.JSONName()

		switch {
		case field.IsList():
			list := message.Get(field).List()
			items := make([]any, 0, list.Len())
			for j := 0; j < list.Len(); j++ {
				item, err := fieldValue(field, list.Get(j))
				if err != nil {
					return nil, err
				}
				items = append(items, item)
			}
			result[name] = items

		case field.IsMap():
			values := message.Get(field).Map()
			items := make(map[string]any, values.Len())
			var mapErr error
			values.Range(func(key protoreflect.MapKey, value protoreflect.Value) bool {
				item, err := fieldValue(field.MapValue(), value)
				if err != nil {
					mapErr = err
					return false
				}
				items[key.String()] = item
				return true
			})
			if mapErr != nil {
				return nil, mapErr
			}
			result[name] = items

		case field.HasPresence() && !message.Has(field):
			result[name] = nil

		default:
			item, err := fieldValue(field, message.Get(field))
			if err != nil {
				return nil, err
			}
			result[name] = item
		}
	}

	return result, nil
}

func fieldValue(field protoreflect.FieldDescriptor, value protoreflect.Value) (any, error) {
	if field.Message() != nil {
		return messageValue(value.Message())
	}

	switch field.Kind() {
	case protoreflect.StringKind:
		return value.String(), nil
	case protoreflect.BoolKind:
		return value.Bool(), nil
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind:
		return value.Int(), nil
	case protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Sfixed64Kind:
		return value.Int(), nil
	case protoreflect.Uint32Kind, protoreflect.Fixed32Kind:
		return value.Uint(), nil
	case protoreflect.Uint64Kind, protoreflect.Fixed64Kind:
		return value.Uint(), nil
	case protoreflect.FloatKind, protoreflect.DoubleKind:
		return value.Float(), nil
	case protoreflect.BytesKind:
		return value.Bytes(), nil
	case protoreflect.EnumKind:
		enum := field.Enum().Values().ByNumber(value.Enum())
		if enum == nil {
			return nil, fmt.Errorf("unknown enum value %d for %s", value.Enum(), field.FullName())
		}
		return string(enum.Name()), nil
	default:
		return nil, fmt.Errorf("unsupported field kind %s", field.Kind())
	}
}
