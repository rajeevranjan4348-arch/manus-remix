import React from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import { TemplateGallery } from '@/components/images/TemplateGallery';
import { ImageCreationStudio } from '@/components/images/ImageCreationStudio';
import { ImageTemplate, StudioDraft } from '@/lib/imageStudio';
import '@/components/images/imageStudio.css';

/**
 * Image Studio - a fully independent section of Deku AI dedicated to
 * AI image generation. No chat messages or conversation elements are
 * rendered here; navigation and branding stay consistent with the app.
 */
export function ImageStudio() {
  const navigate = useNavigate();

  const openTemplate = (template: ImageTemplate, draft: StudioDraft) => {
    navigate('/images/create', { state: { templateId: template.id, draft } });
  };

  const composeDraft = (draft: StudioDraft) => {
    navigate('/images/create', { state: { draft } });
  };

  return (
    <div className="h-full w-full bg-manus-cream dark:bg-background text-foreground transition-colors">
      <Routes>
        <Route
          index
          element={
            <TemplateGallery
              onBack={() => navigate('/')}
              onOpenTemplate={openTemplate}
              onComposeDraft={composeDraft}
            />
          }
        />
        <Route path="create" element={<ImageCreationStudio onBack={() => navigate('/images')} />} />
      </Routes>
    </div>
  );
}
