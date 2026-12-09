import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface ErrorBannerProps {
    title?: string;
    message: string;
    onRetry?: () => void;
}

export const ErrorBanner: React.FC<ErrorBannerProps> = ({
    title = 'Unable to load data',
    message,
    onRetry,
}) => {
    return (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                    <p className="text-xs font-bold text-rose-900">{title}</p>
                    <p className="text-xs text-rose-700 mt-0.5 break-words">{message}</p>
                </div>
            </div>
            {onRetry && (
                <button
                    type="button"
                    onClick={onRetry}
                    className="cs-btn-danger h-8 px-3 shrink-0"
                >
                    Retry
                </button>
            )}
        </div>
    );
};

