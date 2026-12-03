// Shared plain-object shapes returned by the API (lean JSON, _id as string).
export interface RequisitionDTO {
  _id: string;
  company: string;
  role: string;
  source: string;
  sourceLink?: string;
  headcount: number;
  skills: string[];
  budget?: string;
  location?: string;
  priority: string;
  receivedDate: string;
  status: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PersonDTO {
  _id: string;
  name: string;
  role?: string;
  company: string;
  email?: string;
  phone?: string;
  whatsapp?: string;
  linkedin?: string;
  connectionStatus: string;
  notes?: string;
  requisitionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TouchpointDTO {
  _id: string;
  requisitionId: string;
  personId?: string;
  type: string;
  date: string;
  notes?: string;
  nextFollowUpDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CandidateDTO {
  _id: string;
  name: string;
  role?: string;
  skills: string[];
  experienceYears?: number;
  phone?: string;
  email?: string;
  linkedin?: string;
  resumeLink?: string;
  status: string;
  requisitionId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StatsDTO {
  totalRequisitions: number;
  booked: number;
  inFollowUp: number;
  referred: number;
  activePartners: number;
  followUpsDue: number;
  followUpsOverdue: number;
  totalPeople: number;
  totalCandidates: number;
  placed: number;
  byStage: Record<string, number>;
}
