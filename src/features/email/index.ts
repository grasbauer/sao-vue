/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
export { EmailComposeController } from './controller'
export type {
  EmailAttachmentChoice,
  EmailCompletion,
  EmailComposeRecord,
  EmailControllerOptions,
  EmailPrintAction,
} from './controller'
export { EmailDialogs, workspaceEmailPorts } from './dialogs'
export type { EmailDialogsOptions, SelectEmailTemplate } from './dialogs'
export { default as EmailDialog } from './EmailDialog.vue'
export { default as EmailDialogHost } from './EmailDialogHost.vue'
