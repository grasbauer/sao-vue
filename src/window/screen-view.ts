/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
// View controllers used by modal Sao.Window.Form implementations.
import type { ScreenController } from '../screens/controller'
import type { ScreenView } from '../screens/view'
import { FormViewController } from '../views/form/controller'
import type { FormDescriptor } from '../views/form/state'
import type { ViewDescriptor } from '../views/schema'
import type { TreeView } from '../views/schema'
import { TreeViewController } from '../views/tree/controller'

export function createWindowScreenView(view: ViewDescriptor, screen: ScreenController): ScreenView {
  switch (view.type) {
    case 'tree':
      return new TreeViewController(view as TreeView, screen)
    case 'form':
    case 'list-form':
      return new FormViewController(view as FormDescriptor, screen)
    default:
      return {}
  }
}
