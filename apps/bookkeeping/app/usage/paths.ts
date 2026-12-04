/**
 * Where usage opens, at each level of the tree Bookkeeping allocates it on, in `month`: in a firm,
 * what its bookkeeping agent cost by client, administration, and work; in a client's workspace,
 * what its own assistants cost by administration and work.
 */
export const usagePaths = {
  firm: (firmSlug: string, month: string) => `/f/${firmSlug}/usage?month=${month}`,
  firmClient: (firmSlug: string, clientSlug: string, month: string) =>
    `/f/${firmSlug}/usage/${clientSlug}?month=${month}`,
  firmAdministration: (
    firmSlug: string,
    clientSlug: string,
    administrationSlug: string,
    month: string,
  ) => `/f/${firmSlug}/usage/${clientSlug}/${administrationSlug}?month=${month}`,
  client: (clientSlug: string, month: string) => `/w/${clientSlug}/usage?month=${month}`,
  clientAdministration: (clientSlug: string, administrationSlug: string, month: string) =>
    `/w/${clientSlug}/usage/${administrationSlug}?month=${month}`,
};
