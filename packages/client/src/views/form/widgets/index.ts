/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import type { WidgetRendererRegistry } from '../../registry'
import BinaryWidget from './BinaryWidget.vue'
import BooleanWidget from './BooleanWidget.vue'
import CharWidget from './CharWidget.vue'
import ColorWidget from './ColorWidget.vue'
import DictWidget from './DictWidget.vue'
import DocumentWidget from './DocumentWidget.vue'
import HtmlWidget from './HtmlWidget.vue'
import ImageWidget from './ImageWidget.vue'
import LinkWidget from './LinkWidget.vue'
import MultiSelectionWidget from './MultiSelectionWidget.vue'
import NumberWidget from './NumberWidget.vue'
import PasswordWidget from './PasswordWidget.vue'
import ProgressWidget from './ProgressWidget.vue'
import PysonWidget from './PysonWidget.vue'
import RichTextWidget from './RichTextWidget.vue'
import SelectionWidget from './SelectionWidget.vue'
import TemporalWidget from './TemporalWidget.vue'
import TextWidget from './TextWidget.vue'
import TimeDeltaWidget from './TimeDeltaWidget.vue'
import RelationalWidget from './RelationalWidget.vue'
import ToManyWidget from './ToManyWidget.vue'

export const relationalFormWidgets = {
  many2one: RelationalWidget,
  one2one: RelationalWidget,
  reference: RelationalWidget,
} as const

export const collectionFormWidgets = {
  many2many: ToManyWidget,
  one2many: ToManyWidget,
} as const

export const scalarFormWidgets = {
  binary: BinaryWidget,
  boolean: BooleanWidget,
  callto: LinkWidget,
  char: CharWidget,
  color: ColorWidget,
  date: TemporalWidget,
  datetime: TemporalWidget,
  dict: DictWidget,
  document: DocumentWidget,
  email: LinkWidget,
  float: NumberWidget,
  html: HtmlWidget,
  image: ImageWidget,
  integer: NumberWidget,
  multiselection: MultiSelectionWidget,
  password: PasswordWidget,
  progressbar: ProgressWidget,
  pyson: PysonWidget,
  ...relationalFormWidgets,
  ...collectionFormWidgets,
  richtext: RichTextWidget,
  selection: SelectionWidget,
  sip: LinkWidget,
  text: TextWidget,
  time: TemporalWidget,
  timedelta: TimeDeltaWidget,
  url: LinkWidget,
} as const

export const scalarFormWidgetRegistry = {
  form: scalarFormWidgets,
} as WidgetRendererRegistry

export {
  BinaryWidget,
  BooleanWidget,
  CharWidget,
  ColorWidget,
  DictWidget,
  DocumentWidget,
  HtmlWidget,
  ImageWidget,
  LinkWidget,
  MultiSelectionWidget,
  NumberWidget,
  PasswordWidget,
  ProgressWidget,
  PysonWidget,
  RichTextWidget,
  SelectionWidget,
  TemporalWidget,
  TextWidget,
  TimeDeltaWidget,
  ToManyWidget,
  RelationalWidget as Many2OneWidget,
  RelationalWidget as One2OneWidget,
  RelationalWidget as ReferenceWidget,
}
