import { useState, useEffect, useRef } from 'react';
import { supabase, City } from '../lib/supabase';
import { abbreviationOrClause, exactAbbreviationFirst, singleExactAbbreviation } from '../lib/citySearch';

type SearchCity = City & { city_abbreviation_compact?: string | null };

interface CityAutocompleteInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  /** Only suggest cities flagged as border crossing cities */
  borderCrossingOnly?: boolean;
}

const MAX_SUGGESTIONS = 12;

/** The cities catalog has repeated full names: keep the first row of each name. */
function uniqueByFullName(list: SearchCity[]): SearchCity[] {
  const seen = new Set<string>();
  const out: SearchCity[] = [];
  for (const city of list) {
    const key = (city.city_full_name || city.city_name || '').trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(city);
  }
  return out;
}

export function CityAutocompleteInput({
  value,
  onChange,
  placeholder = 'City',
  className = '',
  borderCrossingOnly = false,
}: CityAutocompleteInputProps) {
  const [searchTerm, setSearchTerm] = useState(value);
  const [suggestions, setSuggestions] = useState<SearchCity[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef(0);

  useEffect(() => {
    setSearchTerm(value);
  }, [value]);

  useEffect(() => {
    const term = searchTerm.trim();
    if (term.length < 2) {
      requestRef.current += 1;
      setSuggestions([]);
      setHighlighted(-1);
      return;
    }
    const timer = window.setTimeout(() => { searchCities(term); }, 200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchTerm, borderCrossingOnly]);

  async function searchCities(term: string) {
    const requestId = ++requestRef.current;
    let query = supabase.from('cities').select('*');
    if (borderCrossingOnly) query = query.eq('is_border_crossing_city', true);

    if (term.includes(',')) {
      // "San Antonio, TX": a comma cannot go inside an or() filter, so match the full name directly
      query = query.ilike('city_full_name', `%${term}%`);
    } else {
      const safe = term.replace(/[()"\\]/g, ' ').trim();
      query = query.or(`city_full_name.ilike.%${safe}%,city_name.ilike.%${safe}%,city_code.ilike.%${safe}%${abbreviationOrClause(safe)}`);
    }

    const { data, error } = await query.order('city_name', { ascending: true }).limit(40);
    if (requestId !== requestRef.current) return;

    if (!error && data) {
      const unique = uniqueByFullName(data as SearchCity[]);
      setSuggestions(exactAbbreviationFirst(unique, term).slice(0, MAX_SUGGESTIONS));
      setHighlighted(-1);
    }
  }

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setShowSuggestions(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    setSearchTerm(newValue);
    setShowSuggestions(true);
    onChange(newValue);
  };

  const handleSelect = (city: City) => {
    const name = city.city_full_name || city.city_name;
    setSearchTerm(name);
    onChange(name);
    setShowSuggestions(false);
    setHighlighted(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const open = showSuggestions && suggestions.length > 0;
    if (e.key === 'ArrowDown') {
      if (suggestions.length === 0) return;
      e.preventDefault();
      setShowSuggestions(true);
      setHighlighted(prev => (prev + 1) % suggestions.length);
      return;
    }
    if (e.key === 'ArrowUp') {
      if (!open) return;
      e.preventDefault();
      setHighlighted(prev => (prev <= 0 ? suggestions.length - 1 : prev - 1));
      return;
    }
    if (e.key === 'Escape') {
      setShowSuggestions(false);
      setHighlighted(-1);
      return;
    }
    if (e.key === 'Enter') {
      const match = open && highlighted >= 0 ? suggestions[highlighted] : singleExactAbbreviation(suggestions, searchTerm);
      if (match) {
        e.preventDefault();
        handleSelect(match);
      }
    }
  };

  return (
    <div ref={wrapperRef} className="relative">
      <input
        type="text"
        value={searchTerm}
        onChange={handleInputChange}
        onFocus={() => setShowSuggestions(true)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={className}
        autoComplete="off"
      />
      {showSuggestions && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 z-50 mt-1 min-w-[16rem] bg-white border border-gray-300 rounded-md shadow-lg max-h-60 overflow-y-auto">
          {suggestions.map((city, index) => (
            <button
              key={city.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleSelect(city)}
              onMouseEnter={() => setHighlighted(index)}
              className={`w-full text-left px-2.5 py-1.5 text-xs transition-colors border-b border-gray-100 last:border-b-0 ${index === highlighted ? 'bg-blue-50' : 'hover:bg-gray-100'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-gray-900">{city.city_full_name || city.city_name}</span>
                {city.city_code && (
                  <span className="text-[11px] text-gray-400 flex-shrink-0">{city.city_code}</span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
