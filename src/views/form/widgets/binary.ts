/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// Shared behavior ported from Tryton's sao/src/view/form.js (Sao.View.Form.BinaryMixin).
import { computed, ref } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import { downloadFile, readFileData } from '../../../core/files'
import type { DataRecordLike, FieldAdapter } from '../../../data/types'
import { useFormContext } from '../context'
import { scalarField } from './common'
import type { ScalarWidgetProps } from './common'

function blobPart(data: unknown): BlobPart {
  if (
    typeof data === 'string'
    || data instanceof Blob
    || data instanceof ArrayBuffer
    || ArrayBuffer.isView(data)
  ) {
    return data as BlobPart
  }
  return data === null || data === undefined ? '' : String(data)
}

export interface BinaryWidgetBehavior {
  readonly adapter: ComputedRef<FieldAdapter | undefined>
  readonly filenameAdapter: ComputedRef<FieldAdapter | undefined>
  readonly filters: ComputedRef<string>
  readonly size: ComputedRef<number | null>
  readonly hasValue: ComputedRef<boolean>
  readonly operationVersion: Readonly<Ref<number>>
  uploadFiles(files: Iterable<File>, stripFilenameExtension?: boolean): Promise<void>
  uploadInput(input: HTMLInputElement): Promise<void>
  dropFiles(event: DragEvent): Promise<void>
  saveAs(): Promise<string | undefined>
  clear(): Promise<void>
}

export function useBinaryWidget(
  props: ScalarWidgetProps,
  defaultFilters = '',
): BinaryWidgetBehavior {
  const { controller } = useFormContext()
  const operationVersion = ref(0)
  const adapter = computed(() => scalarField(props.record, props.field))
  const filename = computed(() =>
    typeof props.field.attributes.filename === 'string' ? props.field.attributes.filename : null,
  )
  const filenameAdapter = computed(() => {
    if (!filename.value || !Object.hasOwn(props.record.model.fields, filename.value)) return undefined
    return props.record.model.fields[filename.value]
  })
  const filters = computed(() => {
    const value = props.field.attributes.filters
    return typeof value === 'string' ? value : defaultFilters
  })

  const size = computed(() => {
    void controller.revision
    void controller.displayVersion
    void operationVersion.value
    const field = adapter.value
    if (!field) return null
    if (field.getSize) return field.getSize(props.record)
    const value = field.get(props.record)
    if (typeof value === 'string' || value instanceof Uint8Array) return value.length
    return typeof value === 'number' ? value : null
  })
  const hasValue = computed(() => size.value !== null && size.value !== undefined)

  async function setFile(
    file: File,
    stripFilenameExtension: boolean,
    record: DataRecordLike,
  ): Promise<void> {
    const field = adapter.value
    if (!field || props.state.readonly) return
    const data = await readFileData(file, !field.getSize)
    await field.setClient(record, data)
    const nameField = filenameAdapter.value
    if (nameField) {
      let name = file.name
      if (stripFilenameExtension) {
        const extension = field.description.filename_ext
        if (typeof extension === 'string' && extension && name.endsWith(`.${extension}`)) {
          name = name.slice(0, -`.${extension}`.length)
        }
      }
      await nameField.setClient(record, name)
    }
    operationVersion.value += 1
  }

  async function uploadFiles(files: Iterable<File>, stripFilenameExtension = false): Promise<void> {
    const record = props.record
    for (const file of Array.from(files)) {
      await setFile(file, stripFilenameExtension, record)
    }
  }

  async function uploadInput(input: HTMLInputElement): Promise<void> {
    await uploadFiles(Array.from(input.files ?? []), true)
    input.value = ''
  }

  async function dropFiles(event: DragEvent): Promise<void> {
    event.preventDefault()
    event.stopPropagation()
    const files: File[] = []
    if (event.dataTransfer?.items) {
      for (const item of Array.from(event.dataTransfer.items)) {
        const file = item.getAsFile()
        if (file) files.push(file)
      }
    } else if (event.dataTransfer?.files) {
      files.push(...Array.from(event.dataTransfer.files))
    }
    await uploadFiles(files, false)
  }

  async function recordName(record: DataRecordLike): Promise<string> {
    const named = record as DataRecordLike & {
      recName?: () => Promise<string>
      rec_name?: () => Promise<string>
    }
    if (named.recName) return named.recName()
    if (named.rec_name) return named.rec_name()
    return ''
  }

  async function saveAs(): Promise<string | undefined> {
    const field = adapter.value
    if (!field) return undefined
    const data = field.getData
      ? await field.getData(props.record)
      : field.get(props.record)
    let name = filenameAdapter.value?.get(props.record)
    if (typeof name !== 'string' || !name) name = await recordName(props.record)
    const extension = field.description.filename_ext
    if (typeof extension === 'string' && extension) name = `${name}.${extension}`
    return downloadFile(blobPart(data), String(name ?? ''))
  }

  async function clear(): Promise<void> {
    const field = adapter.value
    if (!field || props.state.readonly) return
    if (filenameAdapter.value) await filenameAdapter.value.setClient(props.record, null)
    await field.setClient(props.record, null)
    operationVersion.value += 1
  }

  return {
    adapter,
    filenameAdapter,
    filters,
    size,
    hasValue,
    operationVersion,
    uploadFiles,
    uploadInput,
    dropFiles,
    saveAs,
    clear,
  }
}
