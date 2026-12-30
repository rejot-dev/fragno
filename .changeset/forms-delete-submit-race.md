---
"@fragno-dev/forms": minor
---

fix: deleting a form can no longer orphan a submission saved at the same time.
`DELETE /admin/forms/:id` refuses forms that have submissions with `FORM_HAS_RESPONSES` (409), and
submitting re-checks the form in the transaction that saves the response. The `createResponse`
service is replaced by `submitForm` and `submitStaticForm`, which also validate the data.
