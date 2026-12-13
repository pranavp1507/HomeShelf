import { useState, useEffect } from 'react';
import { config } from '../config';
import { Upload, Search, X, Image as ImageIcon, ScanBarcode } from 'lucide-react';
import { useAuth } from './AuthContext';
import { Modal, Button, Input, MultiSelect, type MultiSelectOption } from './ui';
import { apiFetch } from '../utils/api';
import IsbnScanner, { useScannerSupported } from './IsbnScanner';

interface Category {
  id: number;
  name: string;
}

interface Book {
  id?: number;
  title: string;
  author: string;
  isbn: string;
  available?: boolean;
  cover_image_path?: string;
  description?: string;
  categories?: Category[];
  publisher?: string | null;
  published_year?: number | null;
  shelf_location?: string | null;
  notes?: string | null;
}

interface BookFormProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (book: Book) => Promise<Book>;
  bookToEdit?: Book | null;
}


const BookForm = ({ open, onClose, onSubmit, bookToEdit }: BookFormProps) => {
  const [book, setBook] = useState<Book>({ title: '', author: '', isbn: '', description: '' });
  const [lookupIsbn, setLookupIsbn] = useState('');
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [allCategories, setAllCategories] = useState<Category[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<Category[]>([]);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [submitLoading, setSubmitLoading] = useState(false);
  const { token } = useAuth();
  const [scanOpen, setScanOpen] = useState(false);
  const canScan = useScannerSupported();

  useEffect(() => {
    if (bookToEdit) {
      setBook(bookToEdit);
      setLookupIsbn(bookToEdit.isbn);
      setCoverPreview(bookToEdit.cover_image_path ? `${config.apiUrl.replace('/api', '')}${bookToEdit.cover_image_path}` : null);
      setSelectedCategories(bookToEdit.categories || []);
    } else {
      setBook({ title: '', author: '', isbn: '', description: '' });
      setLookupIsbn('');
      setCoverPreview(null);
      setSelectedCategories([]);
    }
    setCoverFile(null);
    if (open && token) fetchAllCategories(); // form is always mounted; only fetch when shown
  }, [bookToEdit, open, token]);

  const handleLookup = async (isbnArg?: string) => {
    const isbn = isbnArg ?? lookupIsbn;
    if (!isbn) return;

    setLookupLoading(true);
    try {
      const response = await apiFetch(`${config.apiUrl}/books/lookup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ isbn }),
      });
      if (!response.ok) {
        throw new Error((await response.json()).error || 'Failed to lookup ISBN');
      }
      const data = await response.json();
      setBook(prev => ({
        ...prev,
        title: data.title || '',
        author: data.author || '',
        isbn,
        description: data.description || '',
        publisher: data.publisher || prev.publisher,
        published_year: data.published_year ?? prev.published_year,
      }));
      setCoverPreview(data.coverUrl || null);
    } catch (error) {
      console.error('Error during ISBN lookup:', error);
    } finally {
      setLookupLoading(false);
    }
  };

  const fetchAllCategories = async () => {
    try {
      const response = await apiFetch(`${config.apiUrl}/categories`);
      if (!response.ok) {
        throw new Error('Failed to fetch categories');
      }
      const data = await response.json();
      setAllCategories(data);
    } catch (error) {
      console.error('Error fetching categories:', error);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setBook((prevBook) => ({ ...prevBook, [name]: value }));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setCoverFile(file);
      setCoverPreview(URL.createObjectURL(file));
    } else {
      setCoverFile(null);
      setCoverPreview(bookToEdit?.cover_image_path ? `${config.apiUrl.replace('/api', '')}${bookToEdit.cover_image_path}` : null);
    }
  };

  const handleRemoveCover = () => {
    setCoverFile(null);
    setCoverPreview(null);
    setBook((prevBook) => ({ ...prevBook, cover_image_path: undefined }));
  };

  const handleCombinedSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitLoading(true);

    try {
      const bookDataWithCategories = {
        ...book,
        // server only updates keys that are sent; null clears, so never send '' / undefined for cleared fields
        publisher: book.publisher?.trim() || null,
        published_year: book.published_year ?? null,
        shelf_location: book.shelf_location?.trim() || null,
        notes: book.notes?.trim() || null,
        categoryIds: selectedCategories.map(cat => cat.id),
      };

      const submittedBook = await onSubmit(bookDataWithCategories);

      if (submittedBook && submittedBook.id && (coverFile || book.cover_image_path === undefined)) {
        if (coverFile) {
          const formData = new FormData();
          formData.append('cover', coverFile);

          const response = await apiFetch(`${config.apiUrl}/books/${submittedBook.id}/cover`, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
            },
            body: formData,
          });

          if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error || 'Failed to upload cover image');
          }

          // Get the updated book with new cover path and update preview
          const updatedBook = await response.json();
          if (updatedBook.cover_image_path) {
            setCoverPreview(`${config.apiUrl.replace('/api', '')}${updatedBook.cover_image_path}`);
          }
        } else if (book.cover_image_path === undefined && bookToEdit?.cover_image_path) {
          const response = await apiFetch(`${config.apiUrl}/books/${submittedBook.id}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`,
            },
            body: JSON.stringify({ ...submittedBook, cover_image_path: null, categoryIds: bookDataWithCategories.categoryIds }),
          });

          if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error || 'Failed to remove cover image');
          }
        }
      }
      onClose();
    } catch (error: any) {
      console.error('Combined submit error:', error);
      throw error;
    } finally {
      setSubmitLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={bookToEdit ? 'Edit Book' : 'Add New Book'}
      size="md"
    >
      <form onSubmit={handleCombinedSubmit} className="space-y-6">
        {/* ISBN Lookup */}
        <div className="flex gap-2">
          <div className="flex-1">
            <Input
              label="Lookup by ISBN/UPC"
              value={lookupIsbn}
              onChange={(e) => setLookupIsbn(e.target.value)}
              placeholder="Enter ISBN to lookup book details"
              fullWidth
            />
          </div>
          <div className="flex items-end">
            <Button
              type="button"
              onClick={() => handleLookup()}
              variant="outline"
              loading={lookupLoading}
              icon={<Search className="h-5 w-5" />}
            >
              Lookup
            </Button>
            {canScan && (
              <Button
                type="button"
                variant="outline"
                className="ml-2"
                onClick={() => setScanOpen(true)}
                icon={<ScanBarcode className="h-5 w-5" />}
              >
                Scan
              </Button>
            )}
          </div>
        </div>

        {/* Book Details */}
        <Input
          label="Title"
          name="title"
          value={book.title}
          onChange={handleChange}
          required
          fullWidth
          autoFocus
        />

        <Input
          label="Author"
          name="author"
          value={book.author}
          onChange={handleChange}
          required
          fullWidth
        />

        <Input
          label="ISBN"
          name="isbn"
          value={book.isbn}
          onChange={handleChange}
          fullWidth
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <Input label="Publisher" name="publisher" maxLength={255} value={book.publisher || ''} onChange={handleChange} fullWidth />
          </div>
          <Input
            type="number"
            label="Year"
            min={0}
            max={new Date().getFullYear() + 1}
            value={book.published_year ?? ''}
            onChange={(e) => setBook(b => ({ ...b, published_year: e.target.value ? Number(e.target.value) : null }))}
            fullWidth
          />
        </div>

        <Input
          label="Shelf location"
          name="shelf_location"
          maxLength={100}
          placeholder="e.g. Living room, shelf 2"
          value={book.shelf_location || ''}
          onChange={handleChange}
          fullWidth
        />

        {/* Description */}
        <div>
          <label htmlFor="description" className="block text-sm font-medium text-text-primary mb-2">
            Description / Synopsis
          </label>
          <textarea
            id="description"
            name="description"
            value={book.description || ''}
            onChange={handleChange}
            rows={4}
            className="w-full px-4 py-2 rounded-lg border border-border bg-background text-text-primary placeholder-text-tertiary focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent resize-y min-h-[100px]"
            placeholder="Enter a brief description or synopsis of the book..."
          />
          <p className="mt-1 text-xs text-text-tertiary">
            Optional. This description will be displayed in the book details view.
          </p>
        </div>

        <div>
          <label htmlFor="notes" className="block text-sm font-medium text-text-primary mb-2">Notes</label>
          <textarea
            id="notes"
            name="notes"
            value={book.notes || ''}
            onChange={handleChange}
            rows={3}
            maxLength={5000}
            className="w-full px-4 py-2 rounded-lg border border-border bg-background text-text-primary placeholder-text-tertiary focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent resize-y"
          />
        </div>

        {/* Categories */}
        <MultiSelect
          label="Categories"
          options={allCategories as MultiSelectOption[]}
          value={selectedCategories as MultiSelectOption[]}
          onChange={setSelectedCategories}
          placeholder="Select categories"
          fullWidth
        />

        {/* Cover Image */}
        <div>
          <label className="block text-sm font-medium text-text-primary mb-2">
            Book Cover
          </label>
          <div className="flex items-start gap-4">
            {/* Preview */}
            <div className="w-24 h-32 border-2 border-dashed border-border rounded-lg overflow-hidden flex items-center justify-center bg-background-secondary">
              {coverPreview ? (
                <img
                  src={coverPreview}
                  alt="Book cover preview"
                  className="w-full h-full object-cover"
                />
              ) : (
                <ImageIcon className="h-8 w-8 text-text-tertiary" />
              )}
            </div>

            {/* Upload Controls */}
            <div className="flex-1 space-y-2">
              <label htmlFor="cover-upload" className="block">
                <input
                  accept="image/*"
                  id="cover-upload"
                  type="file"
                  className="hidden"
                  onChange={handleFileChange}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  icon={<Upload className="h-4 w-4" />}
                  className="cursor-pointer"
                  onClick={() => document.getElementById('cover-upload')?.click()}
                >
                  {coverFile ? 'Change Cover' : 'Upload Cover'}
                </Button>
              </label>

              {coverPreview && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleRemoveCover}
                  icon={<X className="h-4 w-4" />}
                  className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20"
                >
                  Remove Cover
                </Button>
              )}

              <p className="text-xs text-text-secondary">
                Recommended: 300x400px, max 5MB
              </p>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-3 pt-4 border-t border-border">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={submitLoading}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={submitLoading}
          >
            {bookToEdit ? 'Save Changes' : 'Add Book'}
          </Button>
        </div>
      </form>
      <IsbnScanner
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onDetected={code => { const isbn = code.replace(/[-\s]/g, '').toUpperCase(); setLookupIsbn(isbn); handleLookup(isbn); }}
      />
    </Modal>
  );
};

export default BookForm;
