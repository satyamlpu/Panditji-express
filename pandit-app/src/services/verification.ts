import { api } from "../lib/api";
import type { Verification } from "../types";
import { ENDPOINTS } from "./endpoints";

/** KYC verification: read state and submit documents (multipart). */
export const verificationService = {
  get() {
    return api.get<Verification>(ENDPOINTS.partner.verification);
  },

  /** Submit a KYC document. The caller builds the FormData (file + fields). */
  submitDocument(form: FormData) {
    return api.postForm(ENDPOINTS.partner.verificationDocuments, form);
  },
};
