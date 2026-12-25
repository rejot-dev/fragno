import { describe, test, expect, afterAll, assert, vi } from "vitest";

import { instantiate } from "@fragno-dev/core";
import { Cursor } from "@fragno-dev/db";
import { buildDatabaseFragmentsTest, drainDurableHooks } from "@fragno-dev/test";

import { formsFragmentDef, routes } from "./index";
import { formsSchema, FORM_RESPONSE_PAGINATION_INDEX_NAME } from "./schema";

// Example JSON Schema from jsonforms.io - Person form
const personDataSchema = {
  type: "object",
  properties: {
    name: {
      type: "string",
      minLength: 1,
    },
    email: {
      type: "string",
      format: "email",
    },
    age: {
      type: "integer",
      minimum: 0,
    },
    bio: {
      type: "string",
    },
  },
  required: ["name", "email"],
};

const personUiSchema = {
  type: "VerticalLayout",
  elements: [
    {
      type: "Control",
      scope: "#/properties/name",
    },
    {
      type: "Control",
      scope: "#/properties/email",
    },
    {
      type: "Control",
      scope: "#/properties/age",
    },
    {
      type: "Control",
      scope: "#/properties/bio",
      options: {
        multi: true,
      },
    },
  ],
};

// Example JSON Schema - Address form with nested object
const addressDataSchema = {
  type: "object",
  properties: {
    street: { type: "string" },
    city: { type: "string" },
    state: { type: "string" },
    zip: { type: "string", pattern: "^[0-9]{5}$" },
    country: {
      type: "string",
      enum: ["US", "CA", "MX"],
    },
  },
  required: ["street", "city", "country"],
};

const addressUiSchema = {
  type: "VerticalLayout",
  elements: [
    { type: "Control", scope: "#/properties/street" },
    {
      type: "HorizontalLayout",
      elements: [
        { type: "Control", scope: "#/properties/city" },
        { type: "Control", scope: "#/properties/state" },
        { type: "Control", scope: "#/properties/zip" },
      ],
    },
    { type: "Control", scope: "#/properties/country" },
  ],
};

// Example JSON Schema - Survey with categorization
const surveyDataSchema = {
  type: "object",
  properties: {
    satisfaction: {
      type: "integer",
      minimum: 1,
      maximum: 5,
    },
    recommend: {
      type: "boolean",
    },
    feedback: {
      type: "string",
    },
    contactMe: {
      type: "boolean",
    },
    contactEmail: {
      type: "string",
      format: "email",
    },
  },
};

const surveyUiSchema = {
  type: "Categorization",
  elements: [
    {
      type: "Category",
      label: "Rating",
      elements: [
        { type: "Control", scope: "#/properties/satisfaction" },
        { type: "Control", scope: "#/properties/recommend" },
      ],
    },
    {
      type: "Category",
      label: "Feedback",
      elements: [
        { type: "Control", scope: "#/properties/feedback", options: { multi: true } },
        { type: "Control", scope: "#/properties/contactMe" },
        {
          type: "Control",
          scope: "#/properties/contactEmail",
          rule: {
            effect: "SHOW",
            condition: {
              scope: "#/properties/contactMe",
              schema: { const: true },
            },
          },
        },
      ],
    },
  ],
};

describe("Forms Fragment", () => {
  describe("Form CRUD Operations", async () => {
    const { fragments, test: testCtx } = await buildDatabaseFragmentsTest()
      .withTestAdapter({ type: "kysely-sqlite" })
      .withFragment("forms", instantiate(formsFragmentDef).withConfig({}).withRoutes(routes))
      .build();

    const formsFragment = fragments.forms;

    afterAll(async () => {
      await testCtx.cleanup();
    });

    test("should create a form with person schema", async () => {
      const response = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "Contact Form",
          slug: "contact-form",
          description: "A simple contact form",
          status: "draft",
          dataSchema: personDataSchema,
          uiSchema: personUiSchema,
        },
      });

      assert(response.type === "json");
      assert(response.status === 200);
      // Response is now just the ID string
      expect(response.data).toEqual(expect.any(String));
    });

    test("should create a form with address schema", async () => {
      const response = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "Shipping Address",
          slug: "shipping-address",
          description: null,
          status: "draft",
          dataSchema: addressDataSchema,
          uiSchema: addressUiSchema,
        },
      });

      assert(response.type === "json");
      assert(response.status === 200);
      // Response is now just the ID string
      expect(response.data).toEqual(expect.any(String));
    });

    test("should return a conflict when creating a form with an existing slug", async () => {
      const response = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "Duplicate Contact Form",
          slug: "contact-form",
          description: null,
          status: "draft",
          dataSchema: personDataSchema,
          uiSchema: personUiSchema,
        },
      });

      assert(response.type === "error");
      assert(response.status === 409);
      assert(response.error.code === "SLUG_ALREADY_EXISTS");
      assert(response.error.message === 'A form with slug "contact-form" already exists');
    });

    test("should list all forms", async () => {
      const response = await formsFragment.callRoute("GET", "/admin/forms");

      assert(response.type === "json");
      assert(response.status === 200);
      expect(response.data).toHaveLength(2);
      expect(response.data.map((f: { title: string }) => f.title)).toContain("Contact Form");
      expect(response.data.map((f: { title: string }) => f.title)).toContain("Shipping Address");
    });

    test("should get a single form by slug", async () => {
      // First create a form
      const createResponse = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "Survey Form",
          slug: "survey",
          description: null,
          status: "open",
          dataSchema: surveyDataSchema,
          uiSchema: surveyUiSchema,
        },
      });
      assert(createResponse.type === "json");

      // Then get it (public route uses slug)
      const response = await formsFragment.callRoute("GET", "/:slug", {
        pathParams: { slug: "survey" },
      });

      assert(response.type === "json");
      assert(response.status === 200);
      assert(response.data.title === "Survey Form");
      expect(response.data.dataSchema).toEqual(surveyDataSchema);
    });

    test("should update a form", async () => {
      // Create a form
      const createResponse = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "Test Form",
          slug: "test-form",
          description: null,
          status: "draft",
          dataSchema: { type: "object", properties: {} },
          uiSchema: { type: "VerticalLayout", elements: [] },
        },
      });
      assert(createResponse.type === "json");
      // Response is now just the ID string
      const formId = createResponse.data;

      // Update it via handlerTx (UnitOfWork with .check() doesn't work in test adapter)
      // TODO: Add coverage for services.updateForm once the test adapter supports .check().
      const form = await (async () => {
        const uow = formsFragment.db
          .createUnitOfWork("read")
          .forSchema(formsSchema)
          .findFirst("form", (b) => b.whereIndex("primary", (eb) => eb("id", "=", formId)));
        await uow.executeRetrieve();
        return (await uow.retrievalPhase)[0];
      })();
      assert(form);

      {
        const uow = formsFragment.db.createUnitOfWork("update-form").forSchema(formsSchema);
        uow.update("form", form.id, (b) =>
          b.set({
            title: "Updated Test Form",
            description: "Now with a description",
            version: form.version + 1,
            updatedAt: new Date(),
          }),
        );
        const { success } = await uow.executeMutations();
        if (!success) {
          throw new Error("Failed to update form");
        }
      }

      // Verify update through the authenticated admin route.
      const getResponse = await formsFragment.callRoute("GET", "/admin/forms/:id", {
        pathParams: { id: formId },
      });

      assert(getResponse.type === "json");
      assert(getResponse.status === 200);
      assert(getResponse.data.title === "Updated Test Form");
      assert(getResponse.data.description === "Now with a description");
      assert(getResponse.data.version === 2);
    });

    test("should return a conflict when updating a form to an existing slug", async () => {
      const firstCreateResponse = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "First Unique Form",
          slug: "first-unique-form",
          description: null,
          status: "draft",
          dataSchema: { type: "object" },
        },
      });
      const secondCreateResponse = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "Second Unique Form",
          slug: "second-unique-form",
          description: null,
          status: "draft",
          dataSchema: { type: "object" },
        },
      });
      assert(firstCreateResponse.type === "json");
      assert(secondCreateResponse.type === "json");

      const response = await formsFragment.callRoute("PUT", "/admin/forms/:id", {
        pathParams: { id: secondCreateResponse.data },
        body: { slug: "first-unique-form" },
      });

      assert(response.type === "error");
      assert(response.status === 409);
      assert(response.error.code === "SLUG_ALREADY_EXISTS");
      assert(response.error.message === 'A form with slug "first-unique-form" already exists');
    });

    test("should delete a form", async () => {
      // Create a form
      const createResponse = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "To Delete",
          slug: "to-delete",
          description: null,
          status: "draft",
          dataSchema: { type: "object" },
          uiSchema: { type: "VerticalLayout", elements: [] },
        },
      });
      assert(createResponse.type === "json");
      // Response is now just the ID string
      const formId = createResponse.data;

      // Delete it
      const deleteResponse = await formsFragment.callRoute("DELETE", "/admin/forms/:id", {
        pathParams: { id: formId },
      });

      assert(deleteResponse.type === "json");
      assert(deleteResponse.status === 200);
      // Response is now just boolean
      assert(deleteResponse.data);

      // Verify it's gone (public route uses slug)
      const getResponse = await formsFragment.callRoute("GET", "/:slug", {
        pathParams: { slug: "to-delete" },
      });

      assert(getResponse.type === "error");
      assert(getResponse.status === 404);
    });

    test("should return 404 for non-existent form", async () => {
      const response = await formsFragment.callRoute("GET", "/:slug", {
        pathParams: { slug: "non-existent-slug" },
      });

      assert(response.type === "error");
      assert(response.status === 404);
      assert(response.error.code === "NOT_FOUND");
    });

    test.each(["draft", "closed"] as const)(
      "should not expose %s form definitions through the public route",
      async (status) => {
        const createResponse = await formsFragment.callRoute("POST", "/admin/forms", {
          body: {
            title: `${status} private form`,
            slug: `${status}-private-form`,
            description: null,
            status,
            dataSchema: { type: "object", properties: { privateAnswer: { type: "string" } } },
          },
        });
        assert(createResponse.type === "json");

        const response = await formsFragment.callRoute("GET", "/:slug", {
          pathParams: { slug: `${status}-private-form` },
        });

        assert(response.type === "error");
        assert(response.status === 404);
        assert(response.error.code === "NOT_FOUND");
      },
    );

    test("should reject form creation with invalid JSON Schema", async () => {
      const response = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "Invalid Schema Form",
          slug: "invalid-schema-form",
          description: null,
          status: "draft",
          dataSchema: {
            type: "invalid-type-that-does-not-exist",
          },
          uiSchema: { type: "VerticalLayout", elements: [] },
        },
      });

      assert(response.type === "error");
      assert(response.status === 400);
      assert(response.error.code === "INVALID_JSON_SCHEMA");
    });

    test("should reject form update with invalid JSON Schema", async () => {
      // First create a valid form
      const createResponse = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "Valid Form",
          slug: "valid-form-for-update",
          description: null,
          status: "draft",
          dataSchema: { type: "object", properties: {} },
          uiSchema: { type: "VerticalLayout", elements: [] },
        },
      });
      assert(createResponse.type === "json");
      const formId = createResponse.data;

      // Try to update with invalid schema
      const updateResponse = await formsFragment.callRoute("PUT", "/admin/forms/:id", {
        pathParams: { id: formId },
        body: {
          dataSchema: {
            type: "not-a-valid-json-schema-type",
          },
        },
      });

      assert(updateResponse.type === "error");
      assert(updateResponse.status === 400);
      assert(updateResponse.error.code === "INVALID_JSON_SCHEMA");
    });
  });

  describe("Form Submission", async () => {
    const { fragments, test: testCtx } = await buildDatabaseFragmentsTest()
      .withTestAdapter({ type: "kysely-sqlite" })
      .withFragment("forms", instantiate(formsFragmentDef).withConfig({}).withRoutes(routes))
      .build();

    const formsFragment = fragments.forms;
    let publishedFormId: string;

    afterAll(async () => {
      await testCtx.cleanup();
    });

    test("should not allow submission to draft form", async () => {
      // Create a draft form
      const createResponse = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "Draft Form",
          slug: "draft-form",
          description: null,
          status: "draft",
          dataSchema: personDataSchema,
          uiSchema: personUiSchema,
        },
      });
      assert(createResponse.type === "json");
      // Try to submit
      const submitResponse = await formsFragment.callRoute("POST", "/:slug/submit", {
        pathParams: { slug: "draft-form" },
        body: {
          data: { name: "John", email: "john@example.com" },
        },
      });

      assert(submitResponse.type === "error");
      assert(submitResponse.status === 400);
      assert(submitResponse.error.code === "FORM_NOT_OPEN");
    });

    test("should allow submission to published form", async () => {
      // Create and publish a form
      const createResponse = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "Published Form",
          slug: "published-form",
          description: null,
          status: "draft",
          dataSchema: personDataSchema,
          uiSchema: personUiSchema,
        },
      });
      assert(createResponse.type === "json");
      // Response is now just the ID string
      const formId = createResponse.data;

      // Publish it by updating status
      {
        const form = await (async () => {
          const uow = formsFragment.db
            .createUnitOfWork("read")
            .forSchema(formsSchema)
            .findFirst("form", (b) => b.whereIndex("primary", (eb) => eb("id", "=", formId)));
          await uow.executeRetrieve();
          return (await uow.retrievalPhase)[0];
        })();
        if (!form) {
          throw new Error("Missing form");
        }
        const uow = formsFragment.db.createUnitOfWork("publish-form").forSchema(formsSchema);
        uow.update("form", form.id, (b) => b.set({ status: "open" }));
        const { success } = await uow.executeMutations();
        if (!success) {
          throw new Error("Failed to update form");
        }
      }

      publishedFormId = formId;

      // Submit (public route uses slug)
      const submitResponse = await formsFragment.callRoute("POST", "/:slug/submit", {
        pathParams: { slug: "published-form" },
        body: {
          data: {
            name: "Jane Doe",
            email: "jane@example.com",
            age: 30,
            bio: "Software developer",
          },
        },
      });

      assert(submitResponse.type === "json");
      assert(submitResponse.status === 200);
      // Response is now just the response ID string
      expect(submitResponse.data).toEqual(expect.any(String));
    });

    test("should submit address form data", async () => {
      // Create and publish address form
      const createResponse = await formsFragment.callRoute("POST", "/admin/forms", {
        body: {
          title: "Address Collection",
          slug: "address-collection",
          description: null,
          status: "draft",
          dataSchema: addressDataSchema,
          uiSchema: addressUiSchema,
        },
      });
      assert(createResponse.type === "json");
      // Response is now just the ID string
      const formId = createResponse.data;

      // Publish it
      {
        const form = await (async () => {
          const uow = formsFragment.db
            .createUnitOfWork("read")
            .forSchema(formsSchema)
            .findFirst("form", (b) => b.whereIndex("primary", (eb) => eb("id", "=", formId)));
          await uow.executeRetrieve();
          return (await uow.retrievalPhase)[0];
        })();
        if (!form) {
          throw new Error("Missing form");
        }
        const uow = formsFragment.db.createUnitOfWork("publish-form").forSchema(formsSchema);
        uow.update("form", form.id, (b) => b.set({ status: "open" }));
        const { success } = await uow.executeMutations();
        if (!success) {
          throw new Error("Failed to update form");
        }
      }

      // Submit (public route uses slug)
      const submitResponse = await formsFragment.callRoute("POST", "/:slug/submit", {
        pathParams: { slug: "address-collection" },
        body: {
          data: {
            street: "123 Main St",
            city: "Anytown",
            state: "CA",
            zip: "12345",
            country: "US",
          },
        },
      });

      assert(submitResponse.type === "json");
      assert(submitResponse.status === 200);
      // Response is now just the response ID string
      expect(submitResponse.data).toEqual(expect.any(String));
    });

    test("should paginate submissions for a form", async () => {
      // Submit another response to the published form (public route uses slug)
      await formsFragment.callRoute("POST", "/:slug/submit", {
        pathParams: { slug: "published-form" },
        body: {
          data: { name: "Bob Smith", email: "bob@example.com" },
        },
      });

      const firstPage = await formsFragment.callRoute("GET", "/admin/forms/:id/submissions", {
        pathParams: { id: publishedFormId },
        query: { pageSize: "1", sortOrder: "desc" },
      });

      assert(firstPage.type === "json");
      assert(firstPage.status === 200);
      expect(firstPage.data.submissions).toHaveLength(1);
      assert(firstPage.data.hasNextPage);
      assert(firstPage.data.nextCursor);

      const secondPage = await formsFragment.callRoute("GET", "/admin/forms/:id/submissions", {
        pathParams: { id: publishedFormId },
        query: { pageSize: "1", sortOrder: "desc", cursor: firstPage.data.nextCursor },
      });

      assert(secondPage.type === "json");
      assert(secondPage.status === 200);
      expect(secondPage.data.submissions).toHaveLength(1);
      expect(secondPage.data.submissions[0]?.id).not.toBe(firstPage.data.submissions[0]?.id);
    });

    test("should reject invalid or oversized submission cursors", async () => {
      const oversizedCursor = new Cursor({
        indexName: FORM_RESPONSE_PAGINATION_INDEX_NAME,
        orderDirection: "desc",
        pageSize: 101,
        indexValues: { formId: publishedFormId },
      }).encode();

      for (const cursor of ["not-a-valid-cursor", oversizedCursor]) {
        const response = await formsFragment.callRoute("GET", "/admin/forms/:id/submissions", {
          pathParams: { id: publishedFormId },
          query: { cursor },
        });

        assert(response.type === "error");
        assert(response.status === 400);
        assert(response.error.code === "INVALID_CURSOR");
      }
    });

    test("should get a single submission by ID", async () => {
      // First create a submission
      const form = await (async () => {
        const uow = formsFragment.db
          .createUnitOfWork("read")
          .forSchema(formsSchema)
          .findFirst("form", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", publishedFormId)),
          );
        await uow.executeRetrieve();
        return (await uow.retrievalPhase)[0];
      })();
      assert(form);

      const submissionId = await (async () => {
        const uow = formsFragment.db.createUnitOfWork("create-response").forSchema(formsSchema);
        const created = uow.create("response", {
          formId: form.id.externalId,
          formVersion: form.version,
          data: { name: "Test User", email: "test@test.com" },
        });
        const { success } = await uow.executeMutations();
        if (!success) {
          throw new Error("Failed to create response");
        }
        return created;
      })();

      // Get it
      const response = await formsFragment.callRoute("GET", "/admin/submissions/:id", {
        pathParams: { id: submissionId.valueOf() },
      });

      assert(response.type === "json");
      assert(response.status === 200);
      expect(response.data.data).toEqual({ name: "Test User", email: "test@test.com" });
    });

    test("should delete a submission", async () => {
      // Create a submission
      const form = await (async () => {
        const uow = formsFragment.db
          .createUnitOfWork("read")
          .forSchema(formsSchema)
          .findFirst("form", (b) =>
            b.whereIndex("primary", (eb) => eb("id", "=", publishedFormId)),
          );
        await uow.executeRetrieve();
        return (await uow.retrievalPhase)[0];
      })();
      assert(form);

      const submissionId = await (async () => {
        const uow = formsFragment.db.createUnitOfWork("create-response").forSchema(formsSchema);
        const created = uow.create("response", {
          formId: form.id.externalId,
          formVersion: form.version,
          data: { name: "To Delete", email: "delete@test.com" },
        });
        const { success } = await uow.executeMutations();
        if (!success) {
          throw new Error("Failed to create response");
        }
        return created;
      })();

      // Delete it
      const deleteResponse = await formsFragment.callRoute("DELETE", "/admin/submissions/:id", {
        pathParams: { id: submissionId.valueOf() },
      });

      assert(deleteResponse.type === "json");
      assert(deleteResponse.status === 200);
      // Response is now just boolean
      assert(deleteResponse.data);

      // Verify it's gone
      const getResponse = await formsFragment.callRoute("GET", "/admin/submissions/:id", {
        pathParams: { id: submissionId.valueOf() },
      });

      assert(getResponse.type === "error");
      assert(getResponse.status === 404);
    });

    test("should return 404 when submitting to non-existent form", async () => {
      const response = await formsFragment.callRoute("POST", "/:slug/submit", {
        pathParams: { slug: "non-existent-form" },
        body: {
          data: { name: "Test" },
        },
      });

      assert(response.type === "error");
      assert(response.status === 404);
      assert(response.error.code === "NOT_FOUND");
    });
  });

  describe("Services", async () => {
    const { fragments, test: testCtx } = await buildDatabaseFragmentsTest()
      .withTestAdapter({ type: "kysely-sqlite" })
      .withFragment("forms", instantiate(formsFragmentDef).withConfig({}).withRoutes(routes))
      .build();

    const formsFragment = fragments.forms;

    afterAll(async () => {
      await testCtx.cleanup();
    });

    test("should create form via service", async () => {
      const formId = await formsFragment.fragment.callServices(() =>
        formsFragment.services.createForm({
          title: "Service Created Form",
          slug: "service-form",
          description: null,
          status: "draft",
          dataSchema: surveyDataSchema,
          uiSchema: surveyUiSchema,
        }),
      );

      // createForm now returns just the ID string
      expect(formId).toEqual(expect.any(String));
    });

    test("should get form via service", async () => {
      const createdId = await formsFragment.fragment.callServices(() =>
        formsFragment.services.createForm({
          title: "Get Test",
          slug: "get-test",
          description: null,
          status: "draft",
          dataSchema: { type: "object" },
          uiSchema: { type: "VerticalLayout", elements: [] },
        }),
      );
      assert(createdId);

      const form = await formsFragment.fragment.callServices(() =>
        formsFragment.services.getForm(createdId),
      );
      assert(form?.title === "Get Test");
    });

    test("should list forms via service", async () => {
      const forms = await formsFragment.fragment.callServices(() =>
        formsFragment.services.listForms(),
      );
      expect(forms.length).toBeGreaterThanOrEqual(2);
    });

    test("should update form via handlerTx", async () => {
      const createdId = await formsFragment.fragment.callServices(() =>
        formsFragment.services.createForm({
          title: "Update Test",
          slug: "update-test",
          description: null,
          status: "draft",
          dataSchema: { type: "object" },
          uiSchema: { type: "VerticalLayout", elements: [] },
        }),
      );
      assert(createdId);

      // Update via handlerTx (UnitOfWork with .check() doesn't work in test adapter)
      // TODO: Add coverage for services.updateForm once the test adapter supports .check().
      const form = await formsFragment.fragment.inContext(async function () {
        return await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(formsSchema).findFirst("form", (b) =>
              b.whereIndex("primary", (eb) => eb("id", "=", createdId)),
            ),
          )
          .transformRetrieve(([result]) => result)
          .execute();
      });
      assert(form);

      await formsFragment.fragment.inContext(async function () {
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            forSchema(formsSchema).update("form", form.id, (b) =>
              b.set({
                title: "Updated Title",
                version: form.version + 1,
                updatedAt: new Date(),
              }),
            );
          })
          .execute();
      });

      // Verify via getForm service
      const updated = await formsFragment.fragment.callServices(() =>
        formsFragment.services.getForm(createdId),
      );
      assert(updated?.title === "Updated Title");
      assert(updated?.version === 2);
    });

    test("should delete form via service", async () => {
      const createdId = await formsFragment.fragment.callServices(() =>
        formsFragment.services.createForm({
          title: "Delete Test",
          slug: "delete-test",
          description: null,
          status: "draft",
          dataSchema: { type: "object" },
          uiSchema: { type: "VerticalLayout", elements: [] },
        }),
      );
      assert(createdId);

      // deleteForm returns void
      await formsFragment.fragment.callServices(() => formsFragment.services.deleteForm(createdId));

      const form = await formsFragment.fragment.callServices(() =>
        formsFragment.services.getForm(createdId),
      );
      expect(form).toBeNull();
    });

    test("should validate data against JSON schema", () => {
      // Valid data
      const validResult = formsFragment.services.validateData(personDataSchema, {
        name: "John",
        email: "john@example.com",
      });
      assert(validResult.success);

      // Invalid data - missing required field
      const invalidResult = formsFragment.services.validateData(personDataSchema, {
        name: "John",
      });
      assert(!invalidResult.success);
      if (!invalidResult.success) {
        expect(invalidResult.error.errors[0]).toStrictEqual({
          instancePath: "/email",
          message: "Invalid input: expected string, received undefined",
        });
      }
    });
  });
});

describe("Forms durable hooks", async () => {
  const onFormCreated = vi.fn();
  const onFormUpdated = vi.fn();
  const onFormDeleted = vi.fn();
  const onResponseSubmitted = vi.fn();
  const { fragments, test: testCtx } = await buildDatabaseFragmentsTest()
    .withTestAdapter({ type: "kysely-sqlite" })
    .withFragment(
      "forms-hooks",
      instantiate(formsFragmentDef)
        .withConfig({ onFormCreated, onFormUpdated, onFormDeleted, onResponseSubmitted })
        .withRoutes(routes),
    )
    .build();
  const fragment = fragments["forms-hooks"];
  let hookFormId: string;
  let hookResponseId: string;

  afterAll(async () => {
    await testCtx.cleanup();
  });

  test("delivers form creation after commit through a durable hook", async () => {
    const response = await fragment.callRoute("POST", "/admin/forms", {
      body: {
        title: "Hook form",
        slug: "hook-form",
        description: null,
        status: "open",
        dataSchema: { type: "object", properties: { answer: { type: "string" } } },
      },
    });
    assert(response.type === "json");
    hookFormId = response.data;
    expect(onFormCreated).not.toHaveBeenCalled();

    await drainDurableHooks(fragment.fragment);

    expect(onFormCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        id: response.data,
        slug: "hook-form",
        status: "open",
        createdAt: expect.stringMatching(/Z$/),
      }),
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
  });

  test("delivers form updates after commit through a durable hook", async () => {
    const response = await fragment.callRoute("PUT", "/admin/forms/:id", {
      pathParams: { id: hookFormId },
      body: { title: "Updated hook form" },
    });
    assert(response.type === "json");
    expect(onFormUpdated).not.toHaveBeenCalled();

    await drainDurableHooks(fragment.fragment);

    expect(onFormUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        id: hookFormId,
        title: "Updated hook form",
        status: "open",
        createdAt: expect.stringMatching(/Z$/),
        updatedAt: expect.stringMatching(/Z$/),
      }),
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
  });

  test("delivers stored responses after commit through a durable hook", async () => {
    const response = await fragment.callRoute("POST", "/:slug/submit", {
      pathParams: { slug: "hook-form" },
      body: { data: { answer: "yes" } },
    });
    assert(response.type === "json");
    hookResponseId = response.data;
    expect(onResponseSubmitted).not.toHaveBeenCalled();

    await drainDurableHooks(fragment.fragment);

    expect(onResponseSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({
        id: response.data,
        data: { answer: "yes" },
        formVersion: 1,
        submittedAt: expect.stringMatching(/Z$/),
      }),
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
  });

  test("delivers form deletion after commit through a durable hook", async () => {
    await fragment.callRoute("DELETE", "/admin/submissions/:id", {
      pathParams: { id: hookResponseId },
    });
    const response = await fragment.callRoute("DELETE", "/admin/forms/:id", {
      pathParams: { id: hookFormId },
    });
    assert(response.type === "json");
    expect(onFormDeleted).not.toHaveBeenCalled();

    await drainDurableHooks(fragment.fragment);

    expect(onFormDeleted).toHaveBeenCalledWith(
      expect.objectContaining({
        id: hookFormId,
        title: "Updated hook form",
        status: "open",
        createdAt: expect.stringMatching(/Z$/),
        updatedAt: expect.stringMatching(/Z$/),
        deletedAt: expect.stringMatching(/Z$/),
      }),
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
  });
});

const raceDrivers = ["kysely-sqlite", "kysely-pglite"] as const;

describe.each(raceDrivers)("Form and submission races (%s)", async (type) => {
  /** Runs once, between the reads and writes of the next request that reads forms. */
  let beforeNextWrite: (() => Promise<void>) | null = null;
  const { fragments, test: testCtx } = await buildDatabaseFragmentsTest()
    .withTestAdapter({
      type,
      uowConfig: {
        instrumentation: {
          async afterRetrieve() {
            const interleave = beforeNextWrite;
            beforeNextWrite = null;
            await interleave?.();
          },
        },
      },
    })
    .withFragment(
      "forms",
      instantiate(formsFragmentDef)
        .withConfig({
          staticForms: [
            {
              id: "static-feedback",
              slug: "static-feedback",
              title: "Feedback",
              version: 3,
              dataSchema: { type: "object", properties: { answer: { type: "string" } } },
            },
          ],
        })
        .withRoutes(routes),
    )
    .build();
  const { forms } = fragments;

  afterAll(async () => {
    await testCtx.cleanup();
  });

  async function createOpenForm(slug: string) {
    const created = await forms.callRoute("POST", "/admin/forms", {
      body: {
        title: slug,
        slug,
        description: null,
        status: "open",
        dataSchema: {
          type: "object",
          properties: { answer: { type: "string" } },
          required: ["answer"],
        },
      },
    });
    assert(created.type === "json");
    return created.data;
  }

  const submit = (slug: string) =>
    forms.callRoute("POST", "/:slug/submit", {
      pathParams: { slug },
      body: { data: { answer: "yes" } },
    });
  const deleteForm = (id: string) =>
    forms.callRoute("DELETE", "/admin/forms/:id", { pathParams: { id } });

  async function listSubmissions(id: string) {
    const listed = await forms.callRoute("GET", "/admin/forms/:id/submissions", {
      pathParams: { id },
    });
    assert(listed.type === "json");
    return listed.data.submissions;
  }

  test("keeps a form whose submission commits while it is being deleted", async () => {
    const formId = await createOpenForm("submit-wins");
    beforeNextWrite = async () => {
      assert((await submit("submit-wins")).type === "json");
    };

    const deleted = await deleteForm(formId);

    assert(deleted.type === "error");
    assert(deleted.status === 409);
    assert(deleted.error.code === "FORM_HAS_RESPONSES");
    const form = await forms.callRoute("GET", "/admin/forms/:id", { pathParams: { id: formId } });
    assert(form.type === "json");
    expect(await listSubmissions(formId)).toHaveLength(1);
  });

  test("refuses a submission whose form is deleted while it is being saved", async () => {
    const formId = await createOpenForm("delete-wins");
    beforeNextWrite = async () => {
      assert((await deleteForm(formId)).type === "json");
    };

    const submitted = await submit("delete-wins");

    assert(submitted.type === "error");
    assert(submitted.error.code === "NOT_FOUND");
    expect(await listSubmissions(formId)).toHaveLength(0);
  });

  test("refuses a submission whose form is closed while it is being saved", async () => {
    const formId = await createOpenForm("close-wins");
    beforeNextWrite = async () => {
      const closed = await forms.callRoute("PUT", "/admin/forms/:id", {
        pathParams: { id: formId },
        body: { status: "closed" },
      });
      assert(closed.type === "json");
    };

    const submitted = await submit("close-wins");

    assert(submitted.type === "error");
    assert(submitted.error.code === "FORM_NOT_OPEN");
    expect(await listSubmissions(formId)).toHaveLength(0);
  });

  test("deletes a form once its submissions are gone", async () => {
    const formId = await createOpenForm("emptied");
    const submitted = await submit("emptied");
    assert(submitted.type === "json");
    assert((await deleteForm(formId)).type === "error");

    await forms.callRoute("DELETE", "/admin/submissions/:id", {
      pathParams: { id: submitted.data },
    });

    assert((await deleteForm(formId)).type === "json");
  });

  test("accepts submissions to static forms", async () => {
    assert((await submit("static-feedback")).type === "json");
    expect(await listSubmissions("static-feedback")).toEqual([
      expect.objectContaining({ formVersion: 3, data: { answer: "yes" } }),
    ]);
  });
});
