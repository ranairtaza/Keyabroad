"use client";

import { useState, useRef, useEffect } from "react";
import { Search, Filter, Mail, Phone, MapPin, Book, Calendar, ChevronDown, Upload, X, FileSpreadsheet, CheckCircle2, FileText, Plus, Trash2, QrCode } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import toast from "react-hot-toast";
import { supabase } from "@/lib/auth/legacy";
import StudentProfileModal from '@/components/StudentProfileModal';
import { useRole } from "@/components/RoleContext";

interface StudentRecord {
  id: string;
  ticket_number: string;
  name: string;
  father_name: string;
  phone: string;
  email: string;
  test_date_time: string | null;
  target_destination: string;
  language_test: string;
  pipeline_type: string;
  university_applied: string | null;
  target_score: string | null;
  file_urls: string[];
  countries?: string;
  qualifications?: string;
}

const ALL_DESTINATIONS = [
  "UK", "USA", "Canada", "Ireland", "Malta", "Cyprus", 
  "Germany", "Australia", "France", "Sweden", "Italy", 
  "Finland", "Netherlands", "Malaysia", "Dubai"
];

const ALL_LANGUAGES = ["IELTS", "PTE", "TOEFL", "Duolingo", "Other", "None"];

export default function StudentDatabasePage() {
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [countryFilter, setCountryFilter] = useState("All");
  const [languageFilter, setLanguageFilter] = useState("All");
  const [isLoading, setIsLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<
    | { mode: "single"; id: string; name?: string }
    | { mode: "bulk"; ids: string[] }
    | null
  >(null);
  const isFetchingRef = useRef(false);
  const { role } = useRole();
  
  // Add Student Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Profile / Edit Modal State
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [selectedStudentForProfile, setSelectedStudentForProfile] = useState<StudentRecord | null>(null);

  // QR Modal State
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);
  const [isGeneratingTicket, setIsGeneratingTicket] = useState(false);
  const walkInUrl = `${process.env.NEXT_PUBLIC_WEB_URL || "https://www.keyabroad.com"}/walk-in`;

  // Follow-up Modal State
  const [isFollowUpModalOpen, setIsFollowUpModalOpen] = useState(false);
  const [selectedStudentForFollowUp, setSelectedStudentForFollowUp] = useState<StudentRecord | null>(null);
  const [followUpData, setFollowUpData] = useState({
    date: "",
    notes: "",
    assignTo: "Admin"
  });

  // Form State
  const [formData, setFormData] = useState({
    ticket_number: "STU-NEW",
    name: "",
    father_name: "",
    phone: "",
    email: "",
    target_destination: "UK",
    language_test: "IELTS",
    test_date_time: "",
    pipeline_type: "Admissions",
    university_applied: "",
    target_score: "",
    initial_fee: "",
    initial_fee_months: "1"
  });

  const fetchStudents = async (silent = false) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (!silent) setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('students')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        if (!silent) toast.error('Failed to load database');
      } else {
        const rows = data || [];
        setStudents(rows);
        const validIds = new Set(rows.map((r: StudentRecord) => r.id));
        setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
      }
    } finally {
      isFetchingRef.current = false;
      if (!silent) setIsLoading(false);
    }
  };

  const deleteStudentsByIds = async (ids: string[]) => {
    const response = await fetch('/api/students/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result?.error || 'Failed to delete student record(s)');
    }
    return result as { success: boolean; deletedCount: number; deletedIds: string[] };
  };

  const handleDelete = (student: StudentRecord) => {
    if (role !== "owner") {
      toast.error("Access Denied: Only Admin or Owner can delete records.");
      return;
    }
    setDeleteConfirm({ mode: "single", id: student.id, name: student.name });
  };

  const handleBulkDelete = () => {
    if (role !== "owner") {
      toast.error("Access Denied: Only Admin or Owner can delete records.");
      return;
    }
    if (selectedIds.length === 0) return;
    setDeleteConfirm({ mode: "bulk", ids: [...selectedIds] });
  };

  const executeConfirmedDelete = async () => {
    if (!deleteConfirm) return;
    const target = deleteConfirm;

    if (target.mode === "single") {
      setDeletingId(target.id);
      try {
        await deleteStudentsByIds([target.id]);
        setSelectedIds((prev) => prev.filter((selectedId) => selectedId !== target.id));
        setDeleteConfirm(null);
        toast.success("Record deleted");
        await fetchStudents(true);
      } catch (err: any) {
        toast.error(`Error deleting: ${err.message}`);
      } finally {
        setDeletingId(null);
      }
    } else {
      setIsBulkDeleting(true);
      try {
        const result = await deleteStudentsByIds(target.ids);
        setSelectedIds([]);
        setDeleteConfirm(null);
        toast.success(`Deleted ${result.deletedCount} student record(s)`);
        await fetchStudents(true);
      } catch (err: any) {
        toast.error(`Bulk delete failed: ${err.message}`);
      } finally {
        setIsBulkDeleting(false);
      }
    }
  };

  const handleToggleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedIds(filteredStudents.map((s) => s.id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleToggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  useEffect(() => {
    fetchStudents(false);
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fetchStudents(true);
      }
    }, 15000);
    return () => clearInterval(interval);
  }, []);

  const filteredStudents = students.filter(student => {
    const matchesSearch = 
      student.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      student.email?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      student.phone?.includes(searchQuery) ||
      student.ticket_number?.toLowerCase().includes(searchQuery.toLowerCase());
    
    const matchesCountry = countryFilter === "All" || student.target_destination === countryFilter;
    const matchesLanguage = languageFilter === "All" || student.language_test === languageFilter;

    return matchesSearch && matchesCountry && matchesLanguage;
  });

  const uniqueCountries = ["All", ...ALL_DESTINATIONS];
  const uniqueLanguages = ["All", ...ALL_LANGUAGES];

  const generateNextTicketNumber = async (): Promise<string> => {
    const { data } = await supabase
      .from('students')
      .select('ticket_number');

    const existingSet = new Set<string>();
    let maxNum = 1000;

    (data || []).forEach((row: { ticket_number?: string | null }) => {
      const ticket = row.ticket_number?.trim().toUpperCase();
      if (!ticket) return;
      existingSet.add(ticket);
      const match = ticket.match(/^STU-(\d+)$/);
      if (match) {
        const parsed = parseInt(match[1], 10);
        if (!isNaN(parsed) && parsed > maxNum) {
          maxNum = parsed;
        }
      }
    });

    let nextNum = maxNum + 1;
    while (existingSet.has(`STU-${nextNum}`)) {
      nextNum += 1;
    }
    return `STU-${nextNum}`;
  };

  const openAddStudentModal = async () => {
    setIsModalOpen(true);
    setIsGeneratingTicket(true);
    try {
      const nextTicket = await generateNextTicketNumber();
      setFormData((prev) => ({
        ...prev,
        ticket_number: nextTicket,
      }));
    } finally {
      setIsGeneratingTicket(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    
    try {
      let ticketToUse = formData.ticket_number.trim();
      if (!ticketToUse || ticketToUse.toUpperCase() === 'STU-NEW') {
        ticketToUse = await generateNextTicketNumber();
      } else {
        const { data: existingTicket } = await supabase
          .from('students')
          .select('id')
          .eq('ticket_number', ticketToUse)
          .limit(1);

        if (existingTicket && existingTicket.length > 0) {
          ticketToUse = await generateNextTicketNumber();
          toast(`Ticket ${formData.ticket_number} already exists — assigned ${ticketToUse} instead.`);
        }
      }

      // Insert Student
      const { error: insertError, data: newStudent } = await supabase
        .from('students')
        .insert([{
          ticket_number: ticketToUse,
          name: formData.name,
          father_name: formData.father_name,
          phone: formData.phone,
          email: formData.email,
          target_destination: formData.target_destination,
          language_test: formData.language_test,
          test_date_time: formData.test_date_time ? new Date(formData.test_date_time).toISOString() : null,
          pipeline_type: formData.pipeline_type,
          university_applied: formData.university_applied || null,
          target_score: formData.target_score || null
        }])
        .select()
        .single();

      if (insertError) throw insertError;

      // Log creation activity
      await supabase.from('activity_logs').insert([{
        action_type: 'NEW_STUDENT',
        description: `Added new student record`,
        student_id: newStudent.id,
        employee_name: 'Admin'
      }]);

      // Handle Initial Fee if provided
      if (formData.initial_fee && Number(formData.initial_fee) > 0 && newStudent) {
         const pDate = new Date();
         const nextDue = new Date(pDate);
         nextDue.setMonth(nextDue.getMonth() + parseInt(formData.initial_fee_months));
         
         await supabase.from('fee_logs').insert([{
           student_id: newStudent.id,
           amount_paid: parseFloat(formData.initial_fee),
           months_covered: parseInt(formData.initial_fee_months),
           payment_date: pDate.toISOString(),
           next_due_date: nextDue.toISOString()
         }]);
      }

      toast.success("Student added successfully!");
      setIsModalOpen(false);
      fetchStudents();
      
      // Reset form
      setFormData({
        ticket_number: `STU-${Math.floor(1000 + Math.random() * 9000)}`,
        name: "",
        father_name: "",
        phone: "",
        email: "",
        target_destination: "UK",
        language_test: "IELTS",
        test_date_time: "",
        pipeline_type: "Admissions",
        university_applied: "",
        target_score: "",
        initial_fee: "",
        initial_fee_months: "1"
      });

    } catch (error: any) {
      toast.error(`Error: ${error.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFollowUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentForFollowUp) return;
    setIsSubmitting(true);

    try {
      const { error } = await supabase.from('follow_ups').insert([{
        student_name: selectedStudentForFollowUp.name || (selectedStudentForFollowUp as any).full_name || 'Unknown',
        phone: selectedStudentForFollowUp.phone || (selectedStudentForFollowUp as any).mobile || 'Unknown',
        email: selectedStudentForFollowUp.email || '',
        counselor_name: followUpData.assignTo,
        follow_up_date: followUpData.date,
        notes: followUpData.notes,
        status: 'pending'
      }]);

      if (error) throw error;
      toast.success("Follow-up scheduled!");
      setIsFollowUpModalOpen(false);
      setFollowUpData({ date: "", notes: "", assignTo: "Admin" });
    } catch (error: any) {
      toast.error(`Error: ${error.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4 mb-6">
        <div>
          <h2 className="text-3xl font-bold text-slate-900 mb-2">Student Database</h2>
          <p className="text-slate-400">Comprehensive CRM view of all student records.</p>
        </div>
        
        <div className="flex flex-wrap items-center gap-4">
          <div className="text-slate-400 font-medium bg-slate-900 border border-slate-800 px-4 py-2.5 rounded-lg shadow-sm">
            Total Records: <span className="text-white font-bold ml-1">{filteredStudents.length}</span>
          </div>
          {role === "owner" && selectedIds.length > 0 && (
            <button
              onClick={handleBulkDelete}
              disabled={isBulkDeleting}
              className="flex items-center gap-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white px-4 py-2.5 rounded-lg shadow-md transition-all font-bold"
            >
              <Trash2 size={18} />
              {isBulkDeleting ? "Deleting..." : `Delete Selected (${selectedIds.length})`}
            </button>
          )}
          <button 
            onClick={() => setIsQrModalOpen(true)}
            className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 text-white px-4 py-2.5 rounded-lg shadow-md transition-all font-bold border border-slate-700"
          >
            <QrCode size={18} className="text-primary" /> Walk-In QR
          </button>
          <button 
            onClick={openAddStudentModal}
            className="flex items-center gap-2 bg-primary hover:bg-blue-600 text-white px-4 py-2.5 rounded-lg shadow-md hover:shadow-lg transition-all font-bold"
          >
            <Plus size={18} /> Add Student
          </button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl shadow-sm flex flex-col md:flex-row gap-4">
        {/* Search */}
        <div className="flex-grow relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={18} />
          <input 
            type="text" 
            placeholder="Search by ticket, name, email, or phone..." 
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-10 pr-4 py-2.5 text-white focus:outline-none focus:border-primary transition-colors"
          />
        </div>

        {/* Filters */}
        <div className="flex gap-4">
          <div className="relative min-w-[160px]">
            <select 
              value={countryFilter}
              onChange={(e) => setCountryFilter(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:border-primary transition-colors appearance-none cursor-pointer"
            >
              {uniqueCountries.map(c => (
                <option key={c} value={c}>{c === "All" ? "All Countries" : c}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" size={16} />
          </div>

          <div className="relative min-w-[160px]">
            <select 
              value={languageFilter}
              onChange={(e) => setLanguageFilter(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:border-primary transition-colors appearance-none cursor-pointer"
            >
              {uniqueLanguages.map(l => (
                <option key={l} value={l}>{l === "All" ? "All Languages" : l}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" size={16} />
          </div>
        </div>
      </div>

      {/* Data Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-950 border-b border-slate-800 text-slate-400 text-sm">
                <th className="p-4 w-12">
                  <input
                    type="checkbox"
                    aria-label="Select all filtered students"
                    checked={
                      filteredStudents.length > 0 &&
                      filteredStudents.every((s) => selectedIds.includes(s.id))
                    }
                    onChange={(e) => handleToggleSelectAll(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-primary focus:ring-primary cursor-pointer"
                  />
                </th>
                <th className="p-4 font-semibold whitespace-nowrap">Student Details</th>
                <th className="p-4 font-semibold whitespace-nowrap">Contact Info</th>
                <th className="p-4 font-semibold whitespace-nowrap">Target Destination</th>
                <th className="p-4 font-semibold whitespace-nowrap">Language Test</th>
                <th className="p-4 font-semibold whitespace-nowrap">Files</th>
                <th className="p-4 font-semibold whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={7} className="p-12 text-center text-slate-500">Loading students...</td></tr>
              ) : filteredStudents.length > 0 ? (
                filteredStudents.map((student, index) => (
                  <motion.tr 
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: Math.min(index * 0.02, 0.3) }}
                    key={student.id} 
                    className="border-b border-slate-800/50 hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="p-4">
                      <input
                        type="checkbox"
                        aria-label={`Select ${student.name}`}
                        checked={selectedIds.includes(student.id)}
                        onChange={() => handleToggleSelectOne(student.id)}
                        className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-primary focus:ring-primary cursor-pointer"
                      />
                    </td>
                    <td className="p-4">
                      <div className="font-bold text-white text-base">{student.name}</div>
                      <div className="text-xs text-slate-500 mt-1">S/O {student.father_name}</div>
                      <div className="text-[10px] text-slate-600 mt-1 uppercase tracking-wider">{student.ticket_number}</div>
                    </td>
                    <td className="p-4">
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center gap-2 text-sm text-slate-300">
                          <Phone size={14} className="text-slate-500" /> {student.phone}
                        </div>
                        <div className="flex items-center gap-2 text-sm text-slate-300">
                          <Mail size={14} className="text-slate-500" /> {student.email || 'N/A'}
                        </div>
                      </div>
                    </td>
                    <td className="p-4">
                      <div className="inline-flex items-center gap-2 bg-blue-900/20 text-blue-400 px-3 py-1.5 rounded-lg border border-blue-900/30">
                        <MapPin size={16} /> <span className="font-semibold">{student.target_destination || student.countries || '-'}</span>
                      </div>
                    </td>
                    <td className="p-4">
                      <div className="inline-flex flex-col items-start gap-1">
                        <div className="inline-flex items-center gap-2 bg-emerald-900/20 text-emerald-400 px-3 py-1.5 rounded-lg border border-emerald-900/30">
                          <Book size={16} /> <span className="font-semibold">{student.language_test || student.qualifications || '-'}</span>
                        </div>
                        {student.test_date_time && (
                          <div className="text-xs text-slate-500 flex items-center gap-1 mt-1">
                            <Calendar size={12} /> {new Date(student.test_date_time).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="p-4">
                      {student.file_urls && student.file_urls.length > 0 ? (
                        <div className="flex flex-col gap-1">
                          {student.file_urls.map((url, i) => (
                            <a key={i} href={url} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline flex items-center gap-1">
                              <FileText size={12} /> View File {i + 1}
                            </a>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-600">No files</span>
                      )}
                    </td>
                    <td className="p-4">
                      <div className="flex flex-col gap-2">
                        <button
                          onClick={() => {
                            setSelectedStudentForProfile(student);
                            setIsProfileModalOpen(true);
                          }}
                          className="flex items-center justify-center gap-1 bg-indigo-500/10 text-indigo-400 hover:bg-indigo-500 hover:text-white px-3 py-1.5 rounded-lg border border-indigo-500/30 hover:border-indigo-500 transition-colors text-xs font-bold"
                        >
                          Edit / Timeline
                        </button>
                        <button
                          onClick={() => {
                            setSelectedStudentForFollowUp(student);
                            setIsFollowUpModalOpen(true);
                          }}
                          className="flex items-center justify-center gap-1 bg-orange-500/10 text-orange-500 hover:bg-orange-500 hover:text-white px-3 py-1.5 rounded-lg border border-orange-500/30 hover:border-orange-500 transition-colors text-xs font-bold"
                        >
                          <Calendar size={12} /> Follow-up
                        </button>
                        <button
                          onClick={() => handleDelete(student)}
                          disabled={deletingId === student.id || isBulkDeleting}
                          className="flex items-center justify-center gap-1 bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white disabled:opacity-50 px-3 py-1.5 rounded-lg border border-red-500/30 hover:border-red-500 transition-colors text-xs font-bold"
                        >
                          <Trash2 size={12} /> {deletingId === student.id ? "Deleting..." : "Delete"}
                        </button>
                      </div>
                    </td>
                  </motion.tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="p-12 text-center text-slate-500">
                    <Filter size={32} className="mx-auto mb-3 opacity-50" />
                    <p className="font-medium text-lg text-slate-400">No students found</p>
                    <p className="text-sm">Try adjusting your search or filters.</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Follow-up Modal */}
      <AnimatePresence>
        {isFollowUpModalOpen && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            onClick={() => setIsFollowUpModalOpen(false)}
          >
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-md w-full shadow-2xl relative"
            >
              <button 
                onClick={() => setIsFollowUpModalOpen(false)}
                className="absolute top-4 right-4 text-slate-400 hover:text-white transition-colors bg-slate-800/50 hover:bg-slate-800 p-2 rounded-full"
              >
                <X size={20} />
              </button>

              <h3 className="text-2xl font-bold text-white mb-1">Set Follow-up</h3>
              <p className="text-slate-400 mb-6 text-sm">Schedule a call with {selectedStudentForFollowUp?.name}</p>

              <form onSubmit={handleFollowUpSubmit} className="space-y-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-300">Follow-up Date</label>
                  <input 
                    type="date" 
                    required 
                    min={new Date().toISOString().split('T')[0]}
                    value={followUpData.date} 
                    onChange={e => setFollowUpData({...followUpData, date: e.target.value})} 
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:border-primary transition-colors [color-scheme:dark]" 
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-300">Assign To</label>
                  <input 
                    type="text" 
                    required 
                    placeholder="e.g. Admin, Counselor Name"
                    value={followUpData.assignTo} 
                    onChange={e => setFollowUpData({...followUpData, assignTo: e.target.value})} 
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:border-primary transition-colors" 
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-300">Notes / Purpose</label>
                  <textarea 
                    required 
                    rows={3}
                    placeholder="e.g. Call to discuss missing documents..."
                    value={followUpData.notes} 
                    onChange={e => setFollowUpData({...followUpData, notes: e.target.value})} 
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:border-primary transition-colors resize-none" 
                  />
                </div>
                
                <div className="pt-4 flex gap-3">
                  <button type="button" onClick={() => setIsFollowUpModalOpen(false)} className="flex-1 px-4 py-2.5 border border-slate-700 text-slate-300 hover:bg-slate-800 rounded-lg font-bold transition-colors">Cancel</button>
                  <button type="submit" disabled={isSubmitting} className="flex-1 px-4 py-2.5 bg-orange-500 hover:bg-orange-600 text-white rounded-lg font-bold transition-colors shadow-lg disabled:opacity-50">
                    {isSubmitting ? "Saving..." : "Set Follow-up"}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add Student Modal */}
      <AnimatePresence>
        {isModalOpen && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setIsModalOpen(false)}
          >
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-2xl w-full shadow-2xl relative max-h-[90vh] overflow-y-auto flex flex-col"
            >
              <button 
                onClick={() => setIsModalOpen(false)}
                className="absolute top-4 right-4 text-slate-400 hover:text-white transition-colors bg-slate-800/50 hover:bg-slate-800 p-2 rounded-full"
              >
                <X size={20} />
              </button>

              <h3 className="text-2xl font-bold text-white mb-1">Add New Student</h3>
              <p className="text-slate-400 mb-4 text-sm">Fill out the form below to create a new student record and import their files.</p>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-300 flex items-center justify-between">
                      <span>Ticket Number (Auto-Unique)</span>
                      {isGeneratingTicket && <span className="text-xs text-primary">Checking DB...</span>}
                    </label>
                    <input type="text" required value={formData.ticket_number} onChange={e => setFormData({...formData, ticket_number: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:border-primary transition-colors font-mono" />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-300">Full Name</label>
                    <input type="text" required value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:border-primary transition-colors" />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-300">Father's Name</label>
                    <input type="text" value={formData.father_name} onChange={e => setFormData({...formData, father_name: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:border-primary transition-colors" />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-300">Phone Number</label>
                    <input type="tel" required value={formData.phone} onChange={e => setFormData({...formData, phone: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:border-primary transition-colors" />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-300">Email Address</label>
                    <input type="email" value={formData.email} onChange={e => setFormData({...formData, email: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:border-primary transition-colors" />
                  </div>
                </div>

                {/* Pipeline & Fee Section */}
                <div className="bg-slate-950/50 p-4 rounded-xl border border-slate-800 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-slate-300">Pipeline Type</label>
                      <select value={formData.pipeline_type} onChange={e => setFormData({...formData, pipeline_type: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2 text-white focus:border-primary transition-colors">
                        <option value="Admissions">Admissions</option>
                        <option value="Language">Language Center</option>
                        <option value="Both">Both</option>
                      </select>
                    </div>
                    {(formData.pipeline_type === "Admissions" || formData.pipeline_type === "Both") && (
                      <>
                        <div className="space-y-2">
                          <label className="text-sm font-medium text-slate-300">Target Destination</label>
                          <select value={formData.target_destination} onChange={e => setFormData({...formData, target_destination: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2 text-white focus:border-primary transition-colors">
                            {ALL_DESTINATIONS.map(c => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </div>
                        <div className="space-y-2 md:col-span-2">
                          <label className="text-sm font-medium text-slate-300">University Applied / Target</label>
                          <input type="text" placeholder="e.g. Aston University" value={formData.university_applied} onChange={e => setFormData({...formData, university_applied: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2 text-white focus:border-primary transition-colors" />
                        </div>
                      </>
                    )}
                    
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-slate-300">Language Test</label>
                      <select value={formData.language_test} onChange={e => setFormData({...formData, language_test: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2 text-white focus:border-primary transition-colors">
                        {ALL_LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                      </select>
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-slate-300">Target Bands / Score</label>
                      <input type="text" placeholder="e.g. 7.5 Band or 105 Score" value={formData.target_score} onChange={e => setFormData({...formData, target_score: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2 text-white focus:border-primary transition-colors" />
                    </div>
                    {(formData.pipeline_type === "Language" || formData.pipeline_type === "Both") && (
                      <div className="space-y-2 md:col-span-2">
                        <label className="text-sm font-medium text-slate-300">Test Date & Time (Optional)</label>
                        <input type="datetime-local" value={formData.test_date_time} onChange={e => setFormData({...formData, test_date_time: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2 text-white focus:border-primary transition-colors [color-scheme:dark]" />
                      </div>
                    )}
                  </div>
                  
                  <div className="border-t border-slate-800 pt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-green-400">Initial Fee Paid (Rs)</label>
                      <input type="number" placeholder="0.00" min="0" value={formData.initial_fee} onChange={e => setFormData({...formData, initial_fee: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2 text-white focus:border-green-500 transition-colors" />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-slate-300">Months Covered</label>
                      <input type="number" min="1" value={formData.initial_fee_months} onChange={e => setFormData({...formData, initial_fee_months: e.target.value})} className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2 text-white focus:border-primary transition-colors" />
                    </div>
                  </div>
                </div>

                <div className="pt-4 mt-2 border-t border-slate-800 flex justify-end gap-3 sticky bottom-0 bg-slate-900 pb-2">
                  <button type="button" onClick={() => setIsModalOpen(false)} className="px-6 py-2 rounded-lg text-slate-300 font-medium hover:bg-slate-800 transition-colors">
                    Cancel
                  </button>
                  <button type="submit" disabled={isSubmitting} className="px-6 py-2 rounded-lg bg-primary hover:bg-blue-600 text-white font-bold transition-all shadow-lg flex items-center gap-2 disabled:opacity-50">
                    {isSubmitting ? (
                      <><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div> Saving...</>
                    ) : (
                      "Save Student Record"
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <StudentProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        student={selectedStudentForProfile}
        onUpdate={() => fetchStudents(true)}
      />

      {/* Walk-In QR Code Modal */}
      <AnimatePresence>
        {isQrModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setIsQrModalOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-5 relative text-center"
            >
              <button
                onClick={() => setIsQrModalOpen(false)}
                className="absolute top-4 right-4 text-slate-400 hover:text-white transition-colors bg-slate-800/50 hover:bg-slate-800 p-2 rounded-full"
              >
                <X size={20} />
              </button>

              <div>
                <h3 className="text-xl font-bold text-white flex items-center justify-center gap-2">
                  <QrCode size={22} className="text-primary" /> Walk-In Registration QR
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Students can scan this QR code to fill out the Walk-In registration form.
                </p>
              </div>

              <div className="bg-white p-4 rounded-xl inline-block mx-auto shadow-inner">
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(walkInUrl)}`}
                  alt="Walk-In Registration QR Code"
                  width={240}
                  height={240}
                  className="w-60 h-60"
                />
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-300 font-mono break-all">
                {walkInUrl}
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(walkInUrl);
                    toast.success("Walk-In link copied!");
                  }}
                  className="flex-1 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-sm font-bold transition-colors"
                >
                  Copy Link
                </button>
                <a
                  href={walkInUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 px-4 py-2.5 rounded-lg bg-primary hover:bg-blue-600 text-white text-sm font-bold transition-colors text-center"
                >
                  Open Form
                </a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Non-blocking Delete Confirmation Modal */}
      <AnimatePresence>
        {deleteConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <Trash2 size={20} className="text-red-500" />
                  {deleteConfirm.mode === "bulk"
                    ? `Delete ${deleteConfirm.ids.length} Student Records?`
                    : "Delete Student Record?"}
                </h3>
                <button
                  onClick={() => setDeleteConfirm(null)}
                  disabled={Boolean(deletingId) || isBulkDeleting}
                  className="text-slate-400 hover:text-white transition-colors"
                >
                  <X size={20} />
                </button>
              </div>
              <p className="text-sm text-slate-300">
                {deleteConfirm.mode === "bulk"
                  ? `Are you sure you want to permanently delete ${deleteConfirm.ids.length} selected student record(s)? This cannot be undone.`
                  : `Are you sure you want to permanently delete ${deleteConfirm.name || "this student"}? This cannot be undone.`}
              </p>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteConfirm(null)}
                  disabled={Boolean(deletingId) || isBulkDeleting}
                  className="px-4 py-2 rounded-lg text-slate-300 hover:bg-slate-800 transition-colors text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={executeConfirmedDelete}
                  disabled={Boolean(deletingId) || isBulkDeleting}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-bold transition-colors flex items-center gap-2"
                >
                  <Trash2 size={16} />
                  {deletingId || isBulkDeleting ? "Deleting..." : "Confirm Delete"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
