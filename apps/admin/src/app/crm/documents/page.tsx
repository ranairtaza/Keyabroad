'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/auth/client';
import { Card, CardHeader, CardTitle, CardContent } from '@keyabroad/ui/components/card';
import { Button } from '@keyabroad/ui/components/button';
import { FileSearch, CheckCircle, XCircle } from 'lucide-react';
import { getDocumentUrl } from '@keyabroad/database';
import ConfirmDialog from '@/components/ConfirmDialog';
import toast from 'react-hot-toast';
import {
  type StudentDocumentQueueRow,
  STUDENT_DOCUMENTS_QUEUE_SELECT,
  getDocumentTypeName,
  getStudentDisplayName,
  formatDocumentUploadDate,
  buildDocumentVerificationUpdate,
} from './utils';

export default function DocumentVerificationQueue() {
  const [documents, setDocuments] = useState<StudentDocumentQueueRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [rejectDocId, setRejectDocId] = useState<string | null>(null);
  const supabase = createClient();

  const fetchDocuments = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    const { data, error } = await supabase
      .from('student_documents')
      .select(STUDENT_DOCUMENTS_QUEUE_SELECT)
      .eq('verification_status', 'pending')
      .order('created_at', { ascending: true });

    if (error) {
      setFetchError(error.message);
      toast.error(`Failed to load document queue: ${error.message}`);
    } else {
      setDocuments((data as StudentDocumentQueueRow[]) || []);
    }
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  const handleVerify = async (docId: string, status: 'verified' | 'rejected', rejectionReason?: string) => {
    const { error } = await supabase
      .from('student_documents')
      .update(buildDocumentVerificationUpdate(status, rejectionReason))
      .eq('id', docId);

    if (!error) {
      toast.success(`Document ${status === 'verified' ? 'approved' : 'rejected'}`);
      fetchDocuments();
    } else {
      toast.error(`Failed to update document status: ${error.message}`);
    }
  };

  const handleView = async (storagePath: string) => {
    try {
      const url = await getDocumentUrl(supabase, storagePath);
      window.open(url, '_blank');
    } catch {
      toast.error('Failed to securely retrieve document');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold font-heading text-primary">Document Verification Queue</h1>
          <p className="text-muted-foreground mt-2">
            Review and verify student compliance documents.
          </p>
        </div>
        <Button onClick={fetchDocuments} variant="outline" disabled={loading}>
          Refresh Queue
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileSearch className="w-5 h-5" />
            Pending Verification ({documents.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-center py-8">Loading queue...</div>
          ) : fetchError ? (
            <div className="text-center py-8 text-red-600 bg-red-50 dark:bg-red-950/30 rounded-lg border border-red-200 dark:border-red-900/50">
              Unable to load verification queue: {fetchError}
            </div>
          ) : documents.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground bg-slate-50 dark:bg-slate-900/50 rounded-lg">
              No pending documents require verification at this time.
            </div>
          ) : (
            <div className="space-y-4">
              {documents.map(doc => (
                <div key={doc.id} className="p-4 border rounded-lg flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-slate-900 shadow-sm">
                  <div>
                    <h3 className="font-bold text-lg">{getDocumentTypeName(doc)}</h3>
                    <p className="text-sm text-slate-500">
                      Student: {getStudentDisplayName(doc)} <br/>
                      File: {doc.file_name || 'Unnamed file'} <br/>
                      Uploaded: {formatDocumentUploadDate(doc.created_at)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => handleView(doc.storage_path)}>
                      Preview
                    </Button>
                    <Button 
                      className="bg-green-600 hover:bg-green-700 text-white"
                      onClick={() => handleVerify(doc.id, 'verified')}
                    >
                      <CheckCircle className="w-4 h-4 mr-2" />
                      Approve
                    </Button>
                    <Button 
                      variant="destructive"
                      onClick={() => setRejectDocId(doc.id)}
                    >
                      <XCircle className="w-4 h-4 mr-2" />
                      Reject
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      <ConfirmDialog
        isOpen={!!rejectDocId}
        title="Reject Document?"
        description="Provide an optional reason and confirm rejecting this document."
        confirmLabel="Reject"
        promptLabel="Reason for rejection"
        promptPlaceholder="e.g. Blurry scan or expired document"
        onCancel={() => setRejectDocId(null)}
        onConfirm={async (reason) => {
          if (!rejectDocId) return;
          await handleVerify(rejectDocId, 'rejected', reason);
          setRejectDocId(null);
        }}
      />
    </div>
  );
}
