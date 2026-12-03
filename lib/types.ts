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
  tags: string[];
  assignedTo?: string;
  deadline?: string;
  createdBy?: string;
  stageUpdatedAt: string;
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
  requisitionId?: string;
  personId?: string;
  type: string;
  date: string;
  notes?: string;
  outcome?: string;
  nextStep?: string;
  replyStatus: string;
  nextFollowUpDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskDTO {
  _id: string;
  title: string;
  description?: string;
  priority: string;
  dueDate?: string;
  done: boolean;
  assignedTo?: string;
  relatedType: string;
  relatedId?: string;
  relatedLabel?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityDTO {
  _id: string;
  action: string;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
  actor?: string;
  details?: string;
  createdAt: string;
}

export interface CompanyDTO {
  company: string;
  requisitions: number;
  people: number;
  candidates: number;
  placed: number;
  activePartners: number;
  partnerStatus: string;
  latestActivity?: string;
  contacts: PersonDTO[];
  requisitionList: RequisitionDTO[];
}

export interface ReportDTO {
  totalRequisitions: number;
  totalPeople: number;
  totalCandidates: number;
  placed: number;
  bySource: Record<string, number>;
  byStage: Record<string, number>;
  byPriority: Record<string, number>;
  conversion: { newCount: number; booked: number; referred: number; placed: number; newToBookedPct: number; bookedToReferredPct: number; referredToPlacedPct: number };
  placementsByCompany: { company: string; placed: number; referred: number; requisitions: number }[];
  monthly: { month: string; requisitions: number; placed: number }[];
  followUpsDue: number;
  followUpsOverdue: number;
  waitingForReply: number;
  activePartners: number;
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
