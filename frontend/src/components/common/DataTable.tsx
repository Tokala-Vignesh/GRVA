import React, { useEffect, useState } from 'react';
import { PaginationControls } from './PaginationControls';

export interface DataTableColumn<T> {
    key: string;
    header: string;
    align?: 'left' | 'right';
    render: (row: T) => React.ReactNode;
    className?: string;
}

interface DataTableProps<T> {
    columns: DataTableColumn<T>[];
    data: T[];
    rowKey: (row: T, index: number) => string;
    onRowClick?: (row: T) => void;
    selectedKey?: string | null;
    pageSize?: number;
    emptyState?: React.ReactNode;
    className?: string;
}

export function DataTable<T>({
    columns,
    data,
    rowKey,
    onRowClick,
    selectedKey,
    pageSize = 15,
    emptyState,
    className = '',
}: DataTableProps<T>) {
    const [page, setPage] = useState(1);

    useEffect(() => {
        setPage(1);
    }, [data.length]);

    const totalPages = Math.max(1, Math.ceil(data.length / pageSize));
    const safePage = Math.min(page, totalPages);
    const slice = data.slice((safePage - 1) * pageSize, safePage * pageSize);

    if (data.length === 0 && emptyState) {
        return <>{emptyState}</>;
    }

    return (
        <div className={`cs-card overflow-hidden ${className}`}>
            <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-semibold tracking-wider">
                        <tr>
                            {columns.map((col) => (
                                <th
                                    key={col.key}
                                    className={`py-3 px-4 whitespace-nowrap ${col.align === 'right' ? 'text-right' : 'text-left'
                                        } ${col.className || ''}`}
                                >
                                    {col.header}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {slice.map((row, idx) => {
                            const id = rowKey(row, idx);
                            const isSelected = selectedKey !== undefined && selectedKey !== null && selectedKey === id;
                            return (
                                <tr
                                    key={id}
                                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                                    className={`transition-colors ${onRowClick ? 'cursor-pointer hover:bg-slate-50/80' : ''
                                        } ${isSelected ? 'bg-slate-50' : ''}`}
                                >
                                    {columns.map((col) => (
                                        <td
                                            key={col.key}
                                            className={`py-3 px-4 ${col.align === 'right' ? 'text-right' : 'text-left'} ${col.className || ''}`}
                                        >
                                            {col.render(row)}
                                        </td>
                                    ))}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <PaginationControls
                currentPage={safePage}
                totalPages={totalPages}
                totalItems={data.length}
                pageSize={pageSize}
                onPageChange={setPage}
            />
        </div>
    );
}

