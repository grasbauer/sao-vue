/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { CalendarController } from '../views/calendar/controller'
import { FormViewController } from '../views/form/controller'
import type { FormActionPorts } from '../views/form/state'
import { GraphController } from '../views/graph/controller'
import { ListFormViewController } from '../views/list-form/controller'
import type { ViewDescriptor } from '../views/schema'
import { TreeViewController } from '../views/tree/controller'
import type { ScreenController } from './controller'
import type { ScreenView } from './view'

export function createScreenView(
  view: ViewDescriptor,
  screen: ScreenController,
  formPorts: FormActionPorts = {},
): ScreenView {
  switch (view.type) {
    case 'tree':
      return new TreeViewController(view, screen, {
        ...(formPorts.openRecord ? { openRecord: formPorts.openRecord } : {}),
      })
    case 'form':
      return new FormViewController(view, screen, formPorts)
    case 'graph':
      return new GraphController(view, screen, {
        openKeyword: (keyword, data, context, warning) => screen.openKeyword(keyword, data, context, warning),
      })
    case 'calendar':
      return new CalendarController(view, screen)
    case 'list-form':
      return new ListFormViewController(view, screen, formPorts)
    default: {
      const exhaustive: never = view
      throw new TypeError(`Unsupported view type: ${JSON.stringify(exhaustive)}`)
    }
  }
}
