$( document ).ready(function() {
   lib_onLoad();
});


function lib_onLoad()
{
	var LIST_MAX = 500;	//most songs shown in the list
	var SEARCH_MS = 150;	//typing pause before searching
	var BLANK_ART = "./swirls/base/blank_d.png";	//no-art cover image
	var WHO_COLS = [ "#993333", "#338833", "#3333bb", "#9922aa" ];	//same as the player drop boxes
	
	var SQL = null;
	var db = null;
	var main = null;	//main music folder
	var saved_h = null;	//folder from last time, waiting for a click to allow it
	
	var busy = false;
	
	var list_rows = [];
	var list_match = 0;	//songs matching the current filter
	var panel_song_id = null;
	var panel_req = 0;
	var panel_art_url = "";
	var search_timer = null;
	
	$(document).on("keydown", function(evt)
	{
		if( busy ){
			evt.preventDefault();
			evt.stopPropagation();
		}
	});
	
	
	// who's browsing ///////////
	
	var lib_who = $("#lib_who");
	var who = parseInt( $.cookie("lib_who") || 0 ) || 0;
	set_who( who );
	lib_who.on("change", function()
	{
		set_who( parseInt(this.value) );
		lib_who.blur();
	});
	
	function set_who(w)
	{
		who = w;
		lib_who.val( who );
		lib_who.css( "background", WHO_COLS[who] );
		$.cookie( "lib_who", who, { expires: 3650 } );
	}
	
	function status(s)
	{
		$("#lib_status").text(s);
	}
	
	
	// opening the folder ///////////
	
	if( !window.showDirectoryPicker ){
		status( "this browser can't open folders" );
		return;
	}
	
	jdb_load_handle( function(h)
	{
		if( !h ){
			show_pick( null );
			return;
		}
		jdb_check_perm( h, "read", false, function(ok)
		{
			if( ok ){
				start( h );
			}else{
				show_pick( h );
			}
		});
	});
	
	function show_pick(h)
	{
		saved_h = h;
		$("#lib_main").hide();
		$("#lib_side").hide();
		$("#lib_pick").show();
		if( h ){
			$("#btn_lib_open").text( "open "+h.name ).show();
		}else{
			$("#btn_lib_open").hide();
		}
	}
	
	//allowing a saved folder needs a click
	$("#btn_lib_open").on("click", function()
	{
		if( !saved_h ){  return;  }
		jdb_check_perm( saved_h, "read", true, function(ok)
		{
			if( ok ){
				start( saved_h );
			}else{
				status( "not allowed, pick the folder again" );
			}
		});
	});
	
	$("#btn_lib_pick").on("click", function()
	{
		window.showDirectoryPicker( { mode: "read" } ).then( function(h)
		{
			jdb_check_perm( h, "read", true, function(ok)
			{
				if( ok ){
					start( h );
				}else{
					status( "need permission to open the library" );
				}
			});
		}, function(err)
		{
			console.log( "lib: pick canceled", err );
		});
	});
	
	function start(h)
	{
		if( busy ){  return;  }
		main = h;
		jdb_dirs = {};
		$("#lib_pick").hide();
		status( "loading library..." );
		busy = true;
		
		initSqlJs( { locateFile: function(f){  return f;  } } ).then( function(S)
		{
			SQL = S;
			open_db( false );
		}, function(err)
		{
			busy = false;
			status( "sql.js failed to load: "+err );
		});
	}
	
	//load or reload the library db, optionally keeping the current view
	function open_db( keep_view )
	{
		var scroll = keep_view ? $("#lib_list").scrollTop() : 0;
		jdb_open( SQL, main, function(d, is_new, err)
		{
			busy = false;
			if( err ){
				if( db ){  db.close();  db = null;  }
				status( "can't open the library: "+err+", pick the main music folder" );
				main = null;
				$("#lib_main").hide();
				$("#lib_side").hide();
				$("#lib_list").html( "" );
				hide_panel();
				show_pick( null );
				return;
			}
			if( is_new ){
				if( db ){  db.close();  db = null;  }
				if( d ){  d.close();  }
				//folder opened, but there is no library db yet
				jdb_save_handle( main );
				$("#lib_main").hide();
				$("#lib_side").hide();
				$("#lib_list").html( "" );
				hide_panel();
				status( "no library.db in the jukebox folder, run mp3cleaner" );
				return;
			}
			if( db ){  db.close();  }
			db = d;
			//only a folder that opened is remembered
			jdb_save_handle( main );
			status( "" );
			$("#lib_main").show();
			$("#lib_side").show();
			if( keep_view ){
				last_where_key = "";
				side_invalidate();
				refresh_list();
				$("#lib_list").scrollTop( scroll );
			}else{
				refresh_all();
			}
		});
	}
	
	//player asks for a song file
	function lib_get_file( path, doneFunc )
	{
		if( !main ){  doneFunc(null);  return;  }
		jdb_resolve( main, path, doneFunc );
	}
	window.lib_get_file = lib_get_file;
	
	
	//player library button reopens the db
	function lib_reopen()
	{
		if( busy || !main || !SQL ){  return;  }
		busy = true;
		status( "loading library..." );
		open_db( true );
	}
	window.lib_reopen = lib_reopen;
	
	
	// group sidebar ///////////
	
	//the group tree, its picking and its saved settings are in sidebar.js
	function side_get_db()
	{
		return db;
	}
	
	function side_get_filter()
	{
		return list_where( true );
	}
	
	function side_changed()
	{
		refresh_list();
	}
	
	side_init({
		prefix: "jb_side",
		get_db: side_get_db,
		get_filter: side_get_filter,
		on_change: side_changed,
		cmp_name: lib_cmp_explorer
	});
	
	
	// sort ///////////
	
	$("#lib_sort").on("change", function()
	{
		refresh_list();
	});
	
	// list ///////////
	
	function sync_clear_btns()
	{
		$("#lib_search_wrap").toggleClass( "lib_clear_on", $.trim( $("#lib_search").val() )!="" );
	}
	
	$("#lib_search").on("input", function()
	{
		sync_clear_btns();
		clearTimeout( search_timer );
		search_timer = setTimeout( function()
		{
			side_invalidate();
			refresh_list();
		}, SEARCH_MS );
	});
	
	$("#lib_search_clear").on("click", function()
	{
		$("#lib_search").val( "" );
		sync_clear_btns();
		clearTimeout( search_timer );
		side_invalidate();
		refresh_list();
	});
	
	function refresh_all()
	{
		if( !db ){  return;  }
		last_where_key = "";
		side_invalidate();
		refresh_list();
	}
	
	function refresh_counts()
	{
		if( !db ){  return;  }
		var r = jdb_rows( db, "SELECT sum(s.missing=0) AS songs, sum(s.missing=1) AS lost"
			+" FROM songs s WHERE s.folder_id IN (SELECT id FROM vis_folders)" )[0];
		var shown;
		if( list_rows.length<list_match ){
			shown = list_rows.length+" of "+list_match+" shown";
		}else{
			shown = list_match+" songs";
		}
		var htmls = shown;
		if( r.lost ){  htmls += " &nbsp; "+r.lost+" missing";  }
		$("#lib_counts").html( htmls );
	}
	
	//picked groups and search, same for the list and its count, the sidebar counts skip the groups
	function list_where( skip_group )
	{
		var where = "s.missing=0";
		var params = [];
		
		if( !skip_group ){
			var gw = side_group_where();
			if( gw.sql ){
				where += " AND ("+gw.sql+")";
				params = params.concat( gw.params );
			}
		}
		
		//every word has to match somewhere
		var words = $.trim( $("#lib_search").val() ).split( /\s+/ );
		for( var i=0; i<words.length; i++ ){
			if( words[i]=="" ){  continue;  }
			var like = "%"+lib_like_esc( words[i] )+"%";
			where += " AND (s.title LIKE ? ESCAPE '\\' OR s.artist LIKE ? ESCAPE '\\' OR s.path LIKE ? ESCAPE '\\')";
			params.push( like, like, like );
		}
		return { where: where, params: params };
	}
	
	var last_where_key = "";
	
	function refresh_list()
	{
		if( !db ){  return;  }
		side_refresh();
		var sort = $("#lib_sort").val() || "artist_song";
		
		var q = list_where();
		var from = " songs s JOIN vis_folders vf ON vf.id=s.folder_id ";
		var key = q.where+"\t"+q.params.join("\t");
		var htmls = "";
		var i;
		
		if( key!=last_where_key ){
			list_match = jdb_rows( db, "SELECT count(*) AS n FROM"+from+"WHERE "+q.where, q.params )[0].n || 0;
			last_where_key = key;
		}
		list_rows = jdb_rows( db, "SELECT s.id, s.path, s.title, s.artist, s.album, s.year, s.track, s.size, s.length FROM"+from+"WHERE "+q.where
			+" ORDER BY "+list_order()+" LIMIT "+LIST_MAX, q.params );
		for( i=0; i<list_rows.length; i++ ){
			htmls += "<div class='lib_song' draggable='true' data-i='"+i+"'>"+song_line( list_rows[i], sort )+"</div>";
		}
		$("#lib_list").html( htmls );
		refresh_counts();
	}
	
	//order clause for the current sort, blanks last, then title, then path
	function list_order()
	{
		var sort = $("#lib_sort").val() || "artist_song";
		var song = "CASE WHEN s.title IS NOT NULL AND s.title!='' THEN s.title ELSE "+sql_filename()+" END";
		var parts = [];
		var fields = sort_fields( sort );
		var i, f;
		for( i=0; i<fields.length; i++ ){
			f = fields[i];
			if( f=="track" ){
				parts.push( "CASE WHEN s.track IS NULL THEN 1 ELSE 0 END" );
				parts.push( "s.track" );
			}else
			if( f=="artist" ){  parts.push( sql_text_key("s.artist") );  }else
			if( f=="album" ){  parts.push( sql_text_key("s.album") );  }else
			if( f=="year" ){  parts.push( sql_text_key("s.year") );  }else
			if( f=="folder" ){  parts.push( sql_text_key("vf.path") );  }else
			if( f=="filename" ){  parts.push( sql_text_key( sql_filename() ) );  }else
			if( f=="song" ){  parts.push( sql_text_key( song ) );  }
		}
		parts.push( "s.title COLLATE NOCASE" );
		parts.push( "s.path" );
		return parts.join( ", " );
	}
	
	function sql_filename()
	{
		return "CASE WHEN vf.path IS NULL OR vf.path='' THEN s.path ELSE substr(s.path, length(vf.path)+2) END";
	}
	
	//blank or missing values go last, then the text itself
	function sql_text_key( expr )
	{
		return "CASE WHEN ("+expr+") IS NULL OR ("+expr+")='' THEN 1 ELSE 0 END, ("+expr+") COLLATE NOCASE";
	}
	
	function sort_fields( sort )
	{
		if( sort=="artist_album_track" ){  return ["artist","album","track"];  }
		if( sort=="song" ){  return ["song"];  }
		if( sort=="year_artist_song" ){  return ["year","artist","song"];  }
		if( sort=="folder_artist_song" ){  return ["folder","artist","song"];  }
		if( sort=="folder_track" ){  return ["folder","track"];  }
		if( sort=="folder_song" ){  return ["folder","song"];  }
		if( sort=="filename" ){  return ["filename"];  }
		return ["artist","song"];
	}
	
	function song_line( row, sort )
	{
		var fields = sort_fields( sort );
		var in_sort = {};
		var parts = [];
		var i, f, v, fn, extras, line;
		fn = jdb_base_name( row.path );
		for( i=0; i<fields.length; i++ ){
			f = fields[i];
			in_sort[f] = true;
			v = sort_field_value( row, f, fn );
			if( v!="" ){  parts.push( v );  }
		}
		if( !in_sort.artist && row.artist ){  parts.push( row.artist );  }
		if( !in_sort.song ){
			if( row.title ){
				parts.push( row.title );
			}else
			if( !in_sort.filename ){
				parts.push( fn );
			}
		}
		if( !row.artist && !row.title && !in_sort.filename ){
			for( i=0; i<parts.length; i++ ){
				if( parts[i]==fn ){  break;  }
			}
			if( i==parts.length ){  parts.push( fn );  }
		}
		if( parts.length==0 ){  parts.push( fn );  }
		line = lib_esc( parts.join(" - ") );
		extras = [];
		if( !in_sort.album && row.album ){  extras.push( row.album );  }
		if( !in_sort.year && row.year ){  extras.push( row.year );  }
		if( extras.length>0 ){
			line += "<span class='lib_extra'>["+lib_esc( extras.join(", ") )+"]</span>";
		}
		return line;
	}
	
	function sort_field_value( row, key, fn )
	{
		if( key=="artist" ){  return row.artist || "";  }
		if( key=="album" ){  return row.album || "";  }
		if( key=="year" ){  return row.year || "";  }
		if( key=="song" ){  return row.title || fn;  }
		if( key=="folder" ){
			var slash = row.path.lastIndexOf("/");
			return slash<0 ? "" : row.path.substring( 0, slash );
		}
		if( key=="filename" ){  return fn;  }
		if( key=="track" ){  return lib_pad_track( row.track );  }
		return "";
	}
	
	
	// song panel and adding songs to the player ///////////
	
	function panel_row( label, val )
	{
		if( val==null || val==="" ){  return "";  }
		return "<tr><td>"+label+"</td><td>"+lib_esc( val )+"</td></tr>";
	}
	
	function set_panel_art( url, is_blob )
	{
		if( panel_art_url ){
			URL.revokeObjectURL( panel_art_url );
			panel_art_url = "";
		}
		if( is_blob ){  panel_art_url = url;  }
		$("#lib_panel_art").attr( "src", url );
	}
	
	function hide_panel()
	{
		panel_req++;
		panel_song_id = null;
		$("#lib_panel").hide();
		set_panel_art( "", false );
	}
	
	function show_panel( row )
	{
		if( panel_song_id===row.id && $("#lib_panel").is(":visible") ){  return;  }
		var req = ++panel_req;
		panel_song_id = row.id;
		var fn = jdb_base_name( row.path );
		var slash = row.path.lastIndexOf("/");
		var folder = slash<0 ? "(root)" : row.path.substring( 0, slash );
		var htmls = "<table>"
			+panel_row( "Title", row.title )
			+panel_row( "Artist", row.artist )
			+panel_row( "Album", row.album )
			+panel_row( "Year", row.year )
			+panel_row( "Track", row.track!=null ? ""+row.track : "" )
			+panel_row( "Length", lib_fmt_len( row.length ) )
			+panel_row( "Folder", folder )
			+panel_row( "File", fn )
			+panel_row( "Size", lib_fmt_size( row.size ) )
			+"</table>";
		$("#lib_panel_info").html( htmls );
		set_panel_art( BLANK_ART, false );
		$("#lib_panel").show();
		
		jdb_resolve( main, row.path, function(file)
		{
			if( req!=panel_req || !file ){  return;  }
			jsmediatags.read( file, {
				onSuccess: function(res)
				{
					if( req!=panel_req ){  return;  }
					var pic = res.tags && res.tags.picture;
					if( pic && pic.data ){
						var fmt = pic.format || "image/jpeg";
						if( fmt.indexOf("/")<0 ){  fmt = "image/"+fmt;  }
						var url = URL.createObjectURL( new Blob( [ new Uint8Array(pic.data) ], { type: fmt } ) );
						set_panel_art( url, true );
					}
				},
				onError: function(){}
			});
		});
	}
	
	$("#lib_panel_close").on("click", function()
	{
		hide_panel();
	});
	
	$("#lib_list").on("click", ".lib_song", function()
	{
		var row = list_rows[ $(this).data("i") ];
		if( !row ){  return;  }
		show_panel( row );
	});
	
	$("#lib_list").on("dblclick", ".lib_song", function()
	{
		var row = list_rows[ $(this).data("i") ];
		var el = $(this);
		if( !row ){  return;  }
		var op = window.opener;
		if( !op || op.closed || !op.jb_add_file ){
			status( "player not found, open the library from the player" );
			return;
		}
		jdb_resolve( main, row.path, function(file)
		{
			if( !file ){
				status( "can't open "+row.path );
				return;
			}
			if( op.jb_add_file( file, who ) ){
				//show it went in
				el.addClass( "lib_added" );
				setTimeout( function(){  el.removeClass( "lib_added" );  }, 400 );
			}else{
				status( "player is locked" );
			}
		});
	});
	
	//player tells library drags from other text by the type and marker
	$("#lib_list").on("dragstart", ".lib_song", function(evt)
	{
		var row = list_rows[ $(this).data("i") ];
		if( !row ){  return;  }
		var dt = evt.originalEvent.dataTransfer;
		dt.setData( JDB_DRAG_TYPE, row.path );
		dt.setData( "text/plain", JDB_DRAG_PREFIX+row.path );
		dt.effectAllowed = "copy";
	});
}


//track for display, always at least two digits
function lib_pad_track( t )
{
	if( t==null || t==="" ){  return "";  }
	var n = parseInt( t, 10 );
	if( isNaN(n) ){  return "";  }
	return (n<10 ? "0" : "")+n;
}

//text safe for html
function lib_esc( s )
{
	return String(s).replace( /&/g, "&amp;" ).replace( /</g, "&lt;" ).replace( />/g, "&gt;" ).replace( /"/g, "&quot;" ).replace( /'/g, "&#39;" );
}

//text safe inside a like pattern
function lib_like_esc( s )
{
	return s.replace( /\\/g, "\\\\" ).replace( /%/g, "\\%" ).replace( /_/g, "\\_" );
}

//length in m:ss
function lib_fmt_len( sec )
{
	if( sec==null || !(sec>0) ){  return "";  }
	var s = Math.round( sec );
	var m = Math.floor( s/60 );
	var r = s%60;
	return m+":"+(r<10 ? "0" : "")+r;
}

//file size for display
function lib_fmt_size( bytes )
{
	if( bytes==null ){  return "";  }
	if( bytes<1024 ){  return bytes+" B";  }
	if( bytes<1048576 ){  return (bytes/1024).toFixed(1)+" KB";  }
	return (bytes/1048576).toFixed(1)+" MB";
}
